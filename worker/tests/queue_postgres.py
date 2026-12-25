"""Called only by scripts/integration.py on its socket-only test cluster."""

import os
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event
from uuid import uuid4

import psycopg
from jobs import CONTRACT, POLICY, Queue, PermanentFailure


def run() -> None:
    if os.environ.get("NODE_ENV") != "test" or not os.environ["PGHOST"].startswith(
        "/tmp/pendant-"
    ):
        raise RuntimeError("Run make integration")
    with psycopg.connect(autocommit=True) as admin:
        sql = admin.execute
        # Keep the existing HTTP smoke rows out of this queue exercise.
        sql("UPDATE jobs SET next_run_at=now()+interval '1 day' WHERE status='queued'")
        sql("ALTER ROLE pendant_worker LOGIN")
        user, hardware, device = uuid4(), uuid4(), uuid4()
        sql("INSERT INTO users(id,email) VALUES (%s,'queue@example.invalid')", (user,))
        sql(
            "UPDATE user_settings SET recording_acknowledged=true WHERE user_id=%s",
            (user,),
        )
        sql(
            "INSERT INTO hardware_keys(hardware_id,public_key) VALUES(%s,%s)",
            (hardware, os.urandom(32)),
        )
        sql(
            "INSERT INTO devices(id,hardware_id,user_id,name) VALUES(%s,%s,%s,'test')",
            (device, hardware, user),
        )

        def enqueue() -> None:
            rid = uuid4()
            sql(
                """INSERT INTO recordings(id,user_id,device_id,clip_id,sequence,capture_start_at,capture_timezone,local_date,duration_ms,codec,size_bytes,checksum,storage_key)
                   VALUES (%s,%s,%s,%s,1,now(),'UTC',current_date,1000,'pcm_s16le',32044,repeat('0',64),%s)""",
                (rid, user, device, str(rid), str(rid)),
            )
            sql(
                "INSERT INTO jobs(user_id,type,target_id,idempotency_key) VALUES(%s,'transcribe',%s,%s)",
                (user, rid, str(rid)),
            )

        enqueue()
        enqueue()

        def worker() -> psycopg.Connection:
            return psycopg.connect(user="pendant_worker", autocommit=True)

        with worker() as first, worker() as second:
            a, b = Queue(first), Queue(second)
            barrier = Barrier(2)

            def race(queue: Queue):
                barrier.wait(timeout=5)
                return queue.claim("transcribe")

            with ThreadPoolExecutor(max_workers=2) as pool:
                one, two = pool.map(race, [a, b])
            assert one and two and one.id != two.id and not a.claim("transcribe")
            assert a.heartbeat(one)
            remaining = sql(
                "SELECT extract(epoch from lease_until-now()) FROM jobs WHERE id=%s",
                (one.id,),
            ).fetchone()[0]
            assert POLICY["leaseSeconds"] - 3 < remaining <= POLICY["leaseSeconds"]
            sql(
                "UPDATE jobs SET lease_until=now()-interval '1 second' WHERE id=%s",
                (one.id,),
            )
            assert not a.heartbeat(one) and not a.finish(one, "failed")
            assert b.recover() == 1 and b.recover() == 0 and not b.claim("transcribe")
            previous = one
            for attempt in range(2, POLICY["attemptLimit"] + 1):
                status, delay = sql(
                    "SELECT status,extract(epoch from next_run_at-now()) FROM jobs WHERE id=%s",
                    (one.id,),
                ).fetchone()
                expected = POLICY["retryBaseSeconds"] * 2 ** (attempt - 2)
                assert status == "queued" and expected - 3 < delay <= expected
                sql("UPDATE jobs SET next_run_at=now() WHERE id=%s", (one.id,))
                with worker() as fresh:
                    q = Queue(fresh)
                    current = q.claim("transcribe")
                    assert (
                        current
                        and current.attempts == attempt
                        and current.lease_token != previous.lease_token
                    )
                    assert not a.finish(previous, "failed")
                    assert q.finish(current, "retry")
                    previous = current
            assert (
                sql("SELECT status FROM jobs WHERE id=%s", (one.id,)).fetchone()[0]
                == "failed"
            )

            def broken(*_args) -> None:
                raise RuntimeError("rollback")

            try:
                a.finish(two, "succeeded", broken)
                raise AssertionError("expected rollback")
            except RuntimeError:
                pass
            assert a.heartbeat(two)

            def result(db: psycopg.Connection, _job) -> None:
                db.execute("SELECT 1")

            assert b.finish(two, "succeeded", result)
            assert not a.finish(two, "retry")
            enqueue()
            item = a.claim("transcribe")
            assert item

            def permanent(*_args):
                raise PermanentFailure()

            a.process(item, permanent, Event())
            assert (
                sql("SELECT status FROM jobs WHERE id=%s", (item.id,)).fetchone()[0]
                == "failed"
            )
            enqueue()
            item = a.claim("transcribe")
            assert item
            stop = Event()

            def shutdown(*_args):
                stop.set()
                return result

            a.process(item, shutdown, stop)
            assert (
                sql("SELECT status FROM jobs WHERE id=%s", (item.id,)).fetchone()[0]
                == "queued"
            )
            enqueue()
            item = a.claim("transcribe")
            assert item
            sql(
                "UPDATE user_settings SET recording_acknowledged=false WHERE user_id=%s",
                (user,),
            )
            assert not a.finish(item, "succeeded", result) and not b.heartbeat(item)
            states = {r[0] for r in sql("SELECT DISTINCT status FROM jobs")}
            assert states <= set(CONTRACT["properties"]["status"]["enum"])
            print(
                "Concurrent queue claims, restart, leases, fencing, scheduling, retries, shutdown and cancellation passed"
            )


if __name__ == "__main__":
    run()
