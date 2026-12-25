"""Disposable PostgreSQL. Real restricted roles and queue, no real provider calls."""

import json
import os
from dataclasses import replace
from threading import Event
from uuid import uuid4, UUID

import psycopg
from psycopg.types.json import Jsonb

from ai.journal import rollup
from ai.provider import Config, Unavailable
from ai.worker import claim, handler
from jobs import Queue
from tests.ai_cases import CASES, DeterministicProvider, replay


def exercise(
    admin: psycopg.Connection, db: psycopg.Connection, control: psycopg.Connection
) -> None:
    sql = admin.execute
    sql("UPDATE jobs SET next_run_at=now()+interval '1 year' WHERE status='queued'")
    assert not sql(
        "SELECT has_column_privilege('pendant_ai','recordings','storage_key','SELECT')"
    ).fetchone()[0]
    assert not sql(
        "SELECT has_table_privilege('pendant_ai','reminders','INSERT')"
    ).fetchone()[0]
    assert not sql(
        "SELECT has_table_privilege('pendant_ai','transcript_segments','SELECT')"
    ).fetchone()[0]
    user, hardware, device, session = uuid4(), uuid4(), uuid4(), uuid4()
    sql("INSERT INTO users(id,email) VALUES(%s,'ai@example.invalid')", (user,))
    sql(
        "UPDATE user_settings SET recording_acknowledged=true,external_ai_opt_in=true WHERE user_id=%s",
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
    queue = Queue(control)
    config = Config.parse({})

    def add(index: int, offset: int, group: UUID = session) -> UUID:
        rid = uuid4()
        sql(
            """INSERT INTO recordings(id,user_id,device_id,capture_session_id,clip_id,sequence,
            capture_start_at,capture_timezone,local_date,duration_ms,codec,size_bytes,uploaded_bytes,checksum,storage_key)
            VALUES(%s,%s,%s,%s,%s,0,timestamptz '2024-12-31 18:29Z'+%s*interval '1 minute',
            'Asia/Kolkata',date '2024-12-31'+%s,1000,'pcm_s16le',32044,32044,repeat('0',64),%s)""",
            (
                rid,
                user,
                device,
                group,
                str(rid),
                offset,
                int(offset >= 1),
                f"{user}/{rid}.wav",
            ),
        )
        job = sql(
            """INSERT INTO jobs(user_id,type,target_id,idempotency_key,status,attempts,lease_token,lease_until)
          VALUES(%s,'transcribe',%s,%s,'running',1,gen_random_uuid(),now()+interval '60 seconds') RETURNING id,lease_token""",
            (user, rid, f"transcribe:v1:{rid}"),
        ).fetchone()
        speech = dict(
            status="ready",
            language="en",
            model_version="mock",
            segments=[dict(start_ms=0, end_ms=1000, text=CASES[index].text)],
        )
        assert sql(
            "SELECT publish_speech(%s,%s,1,%s)", (*job, Jsonb(speech))
        ).fetchone()[0]
        assert sql("SELECT finish_job(%s,%s,'succeeded')", job).fetchone()[0]
        return rid

    def run(provider, policy=config):
        item = claim(control)
        assert item and item.user_id == user
        queue.process(item, handler(db, policy, provider), Event())
        return sql(
            "SELECT status,error_code FROM jobs WHERE id=%s", (item.id,)
        ).fetchone()

    def refresh():
        for _ in range(60):
            if not rollup(db):
                return
        raise AssertionError("day remained dirty")

    def jobs_due():
        sql(
            "UPDATE jobs SET next_run_at=now() WHERE user_id=%s AND status='queued'",
            (user,),
        )

    def statuses():
        return sql(
            "SELECT status FROM tasks WHERE user_id=%s ORDER BY created_at", (user,)
        ).fetchall()

    mock = DeterministicProvider(replay)
    first = add(0, 0)
    assert run(mock) == ("succeeded", None)
    refresh()
    assert statuses() == [("suggested",)]
    assert sql(
        "SELECT due_local_date=date '2025-01-01',owner FROM tasks WHERE user_id=%s",
        (user,),
    ).fetchone() == (True, "unknown")
    assert (
        sql(
            "SELECT count(*) FROM ai_usage WHERE user_id=%s AND state='measured'",
            (user,),
        ).fetchone()[0]
        == 1
    )
    assert not claim(control)
    # A duplicate queue delivery cannot create another part or suggestion, or call the provider twice.
    sql(
        "UPDATE jobs SET status='queued',next_run_at=now() WHERE type='extract' AND user_id=%s",
        (user,),
    )
    assert run(mock)[0] == "succeeded" and mock.calls == 1
    refresh()
    assert statuses() == [("suggested",)]
    assert (
        sql("SELECT count(*) FROM ai_extractions WHERE user_id=%s", (user,)).fetchone()[
            0
        ]
        == 1
    )
    add(0, 1)
    assert run(mock) == ("succeeded", None) and mock.calls == 2
    refresh()
    assert statuses() == [("suggested",)]
    assert (
        sql(
            "SELECT count(*) FROM daily_journals WHERE user_id=%s AND processing_state='ready'",
            (user,),
        ).fetchone()[0]
        == 2
    )
    sql(
        """UPDATE daily_journals SET edited_at=now(),content='{"edited":true}' WHERE user_id=%s AND local_date='2024-12-31'""",
        (user,),
    )
    add(42, 3)
    assert run(mock)[0] == "succeeded"
    refresh()
    assert statuses() == [("cancelled",)]
    assert sql(
        """SELECT source_segment_id::text=evidence->>'segmentId',
           extraction_id::text=evidence->>'extractionId',evidence->>'kind'
           FROM tasks WHERE user_id=%s""",
        (user,),
    ).fetchone() == (True, True, "cancellation")
    add(0, -1)
    assert run(mock)[0] == "succeeded"
    refresh()
    assert statuses() == [("cancelled",)]  # late commitment predates cancellation
    assert sql(
        "SELECT content FROM daily_journals WHERE user_id=%s AND edited_at IS NOT NULL",
        (user,),
    ).fetchone()[0] == {"edited": True}
    add(44, 4)
    assert run(mock)[0] == "succeeded"
    refresh()
    assert statuses() == [("suggested",)]
    sql(
        "UPDATE tasks SET status='confirmed',title='manual',revision=revision+1 WHERE user_id=%s",
        (user,),
    )
    add(42, 5)
    assert run(mock)[0] == "succeeded"
    refresh()
    assert statuses() == [("confirmed",)]
    assert not sql("SELECT 1 FROM reminders WHERE user_id=%s", (user,)).fetchone()

    rid = add(2, 8, uuid4())
    assert run(mock, replace(config, limit=1)) == ("queued", "budget")
    assert (
        sql(
            "SELECT attempts FROM jobs WHERE user_id=%s AND error_code='budget'",
            (user,),
        ).fetchone()[0]
        == 0
    )

    def rate(_):
        raise Unavailable(95, rejected=True)

    jobs_due()
    assert run(DeterministicProvider(rate)) == ("queued", "provider")
    assert sql(
        "SELECT next_run_at>now()+interval '90 seconds' FROM jobs WHERE user_id=%s AND error_code='provider'",
        (user,),
    ).fetchone()[0]
    jobs_due()
    assert run(DeterministicProvider(lambda _: "{")) == ("queued", "invalid_output")
    jobs_due()

    def unavailable(_):
        raise Unavailable()

    assert run(DeterministicProvider(unavailable)) == ("queued", "provider")
    assert (
        sql(
            "SELECT count(*) FROM ai_usage WHERE user_id=%s AND state='unknown' AND charged_micros IS NULL",
            (user,),
        ).fetchone()[0]
        == 1
    )
    jobs_due()
    assert run(
        DeterministicProvider(lambda _: replay(json.dumps([{"text": CASES[0].text}])))
    ) == ("failed", "unsupported_evidence")
    assert (
        sql(
            "SELECT count(*) FROM transcripts WHERE recording_id=%s", (rid,)
        ).fetchone()[0]
        == 1
    )

    def pending_count(rid):
        return sql(
            """SELECT count(*) FROM ai_parts p JOIN transcripts t ON p.transcript_id=t.id
            WHERE t.user_id=%s AND t.recording_id=%s""",
            (user, rid),
        ).fetchone()[0]

    removed = add(3, 9, uuid4())

    def delete(payload):
        sql(
            "UPDATE recordings SET status='deleted',deleted_at=now() WHERE user_id=%s AND id=%s",
            (user, removed),
        )
        return replay(payload)

    assert (
        run(DeterministicProvider(delete))[0] == "cancelled"
        and pending_count(removed) == 0
    )

    edited = add(3, 10, uuid4())

    def correct(payload):
        assert sql(
            """SELECT correct_segment(%s,s.id,1,%s) FROM transcript_segments s
          JOIN transcripts t ON t.id=s.transcript_id WHERE t.recording_id=%s""",
            (user, CASES[4].text, edited),
        ).fetchone()[0]
        return replay(payload)

    assert (
        run(DeterministicProvider(correct))[0] == "cancelled"
        and pending_count(edited) == 0
    )
    assert run(mock)[0] == "succeeded" and pending_count(edited) == 1
    assert (
        sql(
            "SELECT count(*) FROM transcripts WHERE recording_id=%s", (edited,)
        ).fetchone()[0]
        == 2
    )

    expired = add(6, 12, uuid4())

    def expire(payload):
        sql(
            "UPDATE jobs SET lease_until=now()-interval '1 second' WHERE user_id=%s AND type='extract' AND status='running'",
            (user,),
        )
        return replay(payload)

    assert (
        run(DeterministicProvider(expire))[0] == "running"
        and pending_count(expired) == 0
    )
    assert queue.recover() >= 1
    jobs_due()
    assert run(mock)[0] == "succeeded" and pending_count(expired) == 1
    revoked = add(2, 13, uuid4())

    def revoke(payload):
        sql(
            "UPDATE user_settings SET external_ai_opt_in=false WHERE user_id=%s",
            (user,),
        )
        return replay(payload)

    assert (
        run(DeterministicProvider(revoke))[0] == "cancelled"
        and pending_count(revoked) == 0
    )
    sql("UPDATE user_settings SET external_ai_opt_in=true WHERE user_id=%s", (user,))
    denied = add(2, 11, uuid4())
    active = claim(control)
    assert active
    calls = mock.calls
    sql("UPDATE user_settings SET external_ai_opt_in=false WHERE user_id=%s", (user,))
    queue.process(active, handler(db, config, mock), Event())
    assert pending_count(denied) == 0 and mock.calls == calls
    sql("UPDATE recordings SET status='deleted',deleted_at=now() WHERE id=%s", (first,))
    refresh()
    assert pending_count(first) == 0
    assert (
        sql(
            "SELECT title FROM tasks WHERE user_id=%s AND status='confirmed'", (user,)
        ).fetchone()[0]
        == "manual"
    )
    print(
        "AI SQL with synthetic provider passed: incremental reuse, budget, backoff, bad output, journals, correction, deletion and consent"
    )


if __name__ == "__main__":
    if os.environ.get("NODE_ENV") != "test" or not os.environ["PGHOST"].startswith(
        "/tmp/pendant-"
    ):
        raise RuntimeError("Use make integration")
    with psycopg.connect(autocommit=True) as admin:
        admin.execute("ALTER ROLE pendant_ai LOGIN")
        with (
            psycopg.connect(user="pendant_ai", autocommit=True) as db,
            psycopg.connect(user="pendant_ai", autocommit=True) as control,
        ):
            exercise(admin, db, control)
