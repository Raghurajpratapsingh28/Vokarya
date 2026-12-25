"""Real v1 volume, restricted worker connection and SQL. Only inference is mocked."""

import os
from hashlib import sha256
from pathlib import Path
from threading import Event
from uuid import UUID, uuid4

import psycopg

from audio import Source
from jobs import Queue
from speech import Recognizer, speech_handler
from tests.test_speech import engine, prediction


def run(admin: psycopg.Connection, db: psycopg.Connection) -> None:
    volume = Path(os.environ["PGHOST"]) / "speech"
    sql = admin.execute
    sql("UPDATE jobs SET next_run_at=now()+interval '1 day' WHERE status='queued'")
    assert not sql(
        "SELECT has_table_privilege('pendant_worker','transcripts','SELECT')"
    ).fetchone()[0]
    assert not sql(
        "SELECT has_function_privilege('pendant_api','speech_source(uuid,uuid)','EXECUTE')"
    ).fetchone()[0]
    session = uuid4()

    def create_account(n: int) -> tuple[UUID, UUID]:
        owner, device, hardware = uuid4(), uuid4(), uuid4()
        sql(
            "INSERT INTO users(id,email) VALUES(%s,%s)",
            (owner, f"speech{n}@example.invalid"),
        )
        sql(
            "UPDATE user_settings SET recording_acknowledged=true,external_ai_opt_in=true WHERE user_id=%s",
            (owner,),
        )
        sql(
            "INSERT INTO hardware_keys(hardware_id,public_key) VALUES(%s,%s)",
            (hardware, os.urandom(32)),
        )
        sql(
            "INSERT INTO devices(id,hardware_id,user_id,name) VALUES(%s,%s,%s,'test')",
            (device, hardware, owner),
        )
        (volume / str(owner)).mkdir(parents=True)
        return owner, device

    user, device = create_account(1)
    other, other_device = create_account(2)

    def enqueue(owner: UUID, rid: UUID, version: int = 1) -> None:
        sql(
            """INSERT INTO jobs(user_id,type,target_id,idempotency_key)
            VALUES(%s,'transcribe',%s,%s) ON CONFLICT DO NOTHING""",
            (owner, rid, f"transcribe:v{version}:{rid}"),
        )

    def clip(
        minutes: int,
        *,
        tenant: UUID = user,
        binding: UUID = device,
        group: UUID = session,
        silence: bool = False,
    ) -> UUID:
        rid = uuid4()
        key = f"{tenant}/{rid}.wav"
        metadata = Source(key, 32044, "", 1000, "pcm_s16le", 1)
        # Digital silence or a nonzero test sample to exercise the fake model.
        raw = metadata.header() + bytes([0 if silence else 1]) + bytes(31999)
        (volume / key).write_bytes(raw)
        sql(
            """INSERT INTO recordings(id,user_id,device_id,capture_session_id,clip_id,sequence,
            capture_start_at,capture_timezone,local_date,duration_ms,codec,size_bytes,uploaded_bytes,checksum,storage_key)
            VALUES(%s,%s,%s,%s,%s,0,timestamptz '2026-01-01 00:00Z'+%s*interval '1 minute',
            'UTC','2026-01-01',1000,'pcm_s16le',32044,32044,%s,%s)""",
            (
                rid,
                tenant,
                binding,
                group,
                str(rid),
                minutes,
                sha256(raw).hexdigest(),
                key,
            ),
        )
        enqueue(tenant, rid)
        return rid

    queue = Queue(db)
    model = engine(prediction(0.6, 1.2), prediction(0.0, 0.4))
    handle = speech_handler(db, Recognizer(model, "mock-v1", False), volume)

    def claim(rid: UUID):
        job = queue.claim("transcribe")
        assert job and job.target_id == rid
        return job

    def process(rid: UUID, expected: str = "succeeded") -> None:
        job = claim(rid)
        queue.process(job, handle, Event())
        assert (
            sql("SELECT status FROM jobs WHERE id=%s", (job.id,)).fetchone()[0]
            == expected
        )

    def group_id(rid: UUID) -> UUID:
        return sql(
            "SELECT conversation_id FROM conversation_recordings WHERE recording_id=%s",
            (rid,),
        ).fetchone()[0]

    def count(rid: UUID) -> int:
        return sql(
            "SELECT count(*) FROM transcripts WHERE recording_id=%s", (rid,)
        ).fetchone()[0]

    blank = clip(0, group=uuid4(), silence=True)
    process(blank)
    assert sql(
        "SELECT status,language FROM transcripts WHERE recording_id=%s", (blank,)
    ).fetchone() == ("blank", "und")
    assert not sql(
        "SELECT FROM jobs WHERE user_id=%s AND type='extract'", (user,)
    ).fetchone()
    model.transcribe.assert_not_called()

    first = clip(0)
    enqueue(user, first)
    process(first)
    assert count(first) == 1 and not queue.claim("transcribe")
    anchor = group_id(first)
    last = clip(10)
    process(last)
    old = group_id(last)
    assert anchor != old
    bridge = clip(5)
    process(bridge)
    assert group_id(bridge) == group_id(last) == anchor
    assert (
        sql("SELECT status FROM conversations WHERE id=%s", (old,)).fetchone()[0]
        == "deleted"
    )
    assert (
        sql(
            "SELECT count(*) FROM jobs WHERE user_id=%s AND type='extract' AND status='queued'",
            (user,),
        ).fetchone()[0]
        == 1
    )
    assert sql(
        """SELECT s.ordinal,s.start_offset_ms,s.end_offset_ms,s.speaker_label,
        s.capture_start_at=r.capture_start_at+s.start_offset_ms*interval '1 millisecond',
        s.capture_end_at=r.capture_start_at+s.end_offset_ms*interval '1 millisecond'
        FROM transcripts t JOIN recordings r ON r.id=t.recording_id
        JOIN transcript_segments s ON t.id=s.transcript_id
        WHERE t.recording_id=%s ORDER BY s.ordinal""",
        (bridge,),
    ).fetchall() == [(0, 0, 400, None, True, True), (1, 600, 1000, None, True, True)]
    separate = clip(5, group=uuid4())
    process(separate)
    assert group_id(separate) != anchor

    foreign = clip(5, tenant=other, binding=other_device)
    foreign_job = claim(foreign)
    assert (
        db.execute(
            "SELECT * FROM speech_source(%s,%s)", (foreign_job.id, uuid4())
        ).fetchone()
        is None
    )
    queue.process(foreign_job, handle, Event())
    assert group_id(foreign) != anchor
    try:
        sql(
            """UPDATE conversation_recordings SET transcript_id=(SELECT id FROM transcripts WHERE recording_id=%s)
             WHERE recording_id=%s""",
            (foreign, first),
        )
        raise AssertionError("cross-user source accepted")
    except psycopg.errors.ForeignKeyViolation:
        pass

    # Superseded version cannot replace newer transcript evidence.
    enqueue(user, first, 2)
    stale = claim(first)
    result = handle(stale, Event())
    sql(
        """INSERT INTO transcripts(user_id,recording_id,model_version,language,status,version)
         VALUES(%s,%s,'newer','und','blank',2)""",
        (user, first),
    )
    assert queue.finish(stale, "succeeded", result)
    assert count(first) == 2
    assert (
        sql(
            "SELECT model_version FROM transcripts WHERE recording_id=%s AND version=2",
            (first,),
        ).fetchone()[0]
        == "newer"
    )
    enqueue(user, first, 3)
    process(first)
    assert count(first) == 3 and group_id(first) == anchor
    assert (
        sql(
            """SELECT version FROM conversation_recordings m JOIN transcripts t ON t.id=m.transcript_id
        WHERE m.recording_id=%s""",
            (first,),
        ).fetchone()[0]
        == 3
    )

    # An exception after SQL publication must roll back segments, grouping and job together.
    retry = clip(12)
    current = claim(retry)
    pending = handle(current, Event())

    def rollback(conn, job):
        assert pending(conn, job)
        raise RuntimeError

    try:
        queue.finish(current, "succeeded", rollback)
        raise AssertionError("missing rollback")
    except RuntimeError:
        pass
    assert count(retry) == 0 and queue.heartbeat(current)
    sql(
        "UPDATE jobs SET lease_until=now()-interval '1 second' WHERE id=%s",
        (current.id,),
    )
    assert not queue.finish(current, "succeeded", pending) and count(retry) == 0
    with psycopg.connect(user="pendant_worker", autocommit=True) as fresh:
        restarted = Queue(fresh)
        assert restarted.recover() == 1
        sql("UPDATE jobs SET next_run_at=now() WHERE id=%s", (current.id,))
        next_job = restarted.claim("transcribe")
        assert (
            next_job
            and next_job.id == current.id
            and next_job.lease_token != current.lease_token
        )
        assert not queue.finish(current, "succeeded", pending)
        restarted.process(
            next_job,
            speech_handler(fresh, Recognizer(model, "mock-v1", False), volume),
            Event(),
        )
        assert count(retry) == 1

    broken = clip(15)
    (volume / str(user) / f"{broken}.wav").write_bytes(bytes(32044))
    process(broken, "failed")
    assert (
        count(broken) == 0
        and sql(
            "SELECT error_code FROM jobs WHERE recording_id=%s", (broken,)
        ).fetchone()[0]
        == "corrupt_audio"
    )
    transient = clip(16)
    model.transcribe.side_effect = TimeoutError()
    process(transient, "queued")
    assert count(transient) == 0
    model.transcribe.side_effect = None
    sql("UPDATE jobs SET next_run_at=now() WHERE recording_id=%s", (transient,))
    process(transient)
    assert count(transient) == 1

    cancelled = clip(17)
    active = claim(cancelled)
    pending = handle(active, Event())
    sql(
        "UPDATE recordings SET deleted_at=now(),status='deleted' WHERE id=%s",
        (cancelled,),
    )
    assert not queue.finish(active, "succeeded", pending) and count(cancelled) == 0
    assert (
        sql("SELECT status FROM jobs WHERE id=%s", (active.id,)).fetchone()[0]
        == "cancelled"
    )
    sql(
        "UPDATE recordings SET deleted_at=now(),status='deleted',ai_status='cancelled' WHERE id=%s",
        (bridge,),
    )
    assert not sql(
        "SELECT 1 FROM conversation_recordings WHERE recording_id=%s", (bridge,)
    ).fetchone()
    assert not sql(
        "SELECT 1 FROM jobs WHERE conversation_id=%s AND status='queued'", (anchor,)
    ).fetchone()
    waiting = clip(20)
    active = claim(waiting)
    pending = handle(active, Event())
    sql(
        "UPDATE user_settings SET recording_acknowledged=false,external_ai_opt_in=false WHERE user_id=%s",
        (user,),
    )
    assert not queue.finish(active, "succeeded", pending) and count(waiting) == 0
    assert not sql(
        "SELECT 1 FROM jobs WHERE user_id=%s AND status IN ('queued','running')",
        (user,),
    ).fetchone()
    assert (
        sql("SELECT ai_status FROM recordings WHERE id=%s", (foreign,)).fetchone()[0]
        == "queued"
    )
    print(
        "Speech SQL and private volume passed with mocked inference: timestamps, grouping, isolation, retries, races, deletion and consent"
    )


if __name__ == "__main__":
    if os.environ.get("NODE_ENV") != "test" or not os.environ["PGHOST"].startswith(
        "/tmp/pendant-"
    ):
        raise RuntimeError("Use make integration")
    with (
        psycopg.connect(autocommit=True) as admin,
        psycopg.connect(user="pendant_worker", autocommit=True) as db,
    ):
        run(admin, db)
