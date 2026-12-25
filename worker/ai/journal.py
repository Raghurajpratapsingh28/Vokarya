"""Deterministic local projection from live, validated evidence. No external calls."""

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from hashlib import sha256
from uuid import UUID
from zoneinfo import ZoneInfo

from psycopg import Connection
from psycopg.types.json import Jsonb


def candidates(db: Connection, owner: UUID, actions: dict[str, dict]) -> None:
    # Replay by capture order, including retractions, independent of ingest order.
    db.execute(
        """UPDATE tasks SET status='cancelled',updated_at=now()
      WHERE user_id=%s AND suggestion_kind IS NOT NULL AND status='suggested'
      AND edited_at IS NULL AND revision=1 AND NOT(evidence_key=ANY(%s::text[]))""",
        (owner, list(actions)),
    )
    for key, item in actions.items():
        if item["kind"] == "cancellation":
            db.execute(
                """UPDATE tasks SET status='cancelled',updated_at=now(),evidence=%s,
                  source_segment_id=%s,extraction_id=%s
              WHERE user_id=%s AND evidence_key=%s AND status IN ('suggested','cancelled')
                AND edited_at IS NULL AND revision=1 AND evidence IS DISTINCT FROM %s""",
                (
                    Jsonb(item),
                    item["segmentId"],
                    item["extractionId"],
                    owner,
                    key,
                    Jsonb(item),
                ),
            )
            continue
        db.execute(
            """INSERT INTO tasks(status,user_id,title,owner,due_at,due_local_date,due_through,timezone,
            timing_uncertainty,original_timing,priority,source_segment_id,extraction_id,evidence_key,suggestion_kind,evidence)
          VALUES('suggested',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
          ON CONFLICT(user_id,evidence_key) DO UPDATE SET status='suggested',updated_at=now(),
            title=excluded.title,due_at=excluded.due_at,due_local_date=excluded.due_local_date,
            due_through=excluded.due_through,timezone=excluded.timezone,timing_uncertainty=excluded.timing_uncertainty,
            original_timing=excluded.original_timing,priority=excluded.priority,source_segment_id=excluded.source_segment_id,
            extraction_id=excluded.extraction_id,suggestion_kind=excluded.suggestion_kind,evidence=excluded.evidence
          WHERE tasks.removed_at IS NULL AND tasks.edited_at IS NULL AND tasks.revision=1 AND tasks.status IN ('suggested','cancelled')
          AND (tasks.status='cancelled' OR tasks.evidence IS DISTINCT FROM excluded.evidence)""",
            (
                owner,
                item["text"],
                item["owner"],
                item["instant"],
                item["date"],
                item["through"],
                item["timezone"],
                item["uncertainty"],
                item["timing"],
                item["priority"],
                item["segmentId"],
                item["extractionId"],
                key,
                item["kind"],
                Jsonb(item),
            ),
        )


def points(db: Connection, owner: UUID, day: date, facts: list[dict]) -> None:
    seen = set()
    for item in facts:
        if item["category"] != "important_points":
            continue
        key = sha256((item["segmentId"] + item["text"]).encode()).hexdigest()
        seen.add(key)
        db.execute(
            """INSERT INTO important_points(user_id,conversation_id,local_date,text,source_segment_id,evidence_key)
           VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT(user_id,evidence_key) DO UPDATE
           SET conversation_id=excluded.conversation_id WHERE important_points.conversation_id<>excluded.conversation_id""",
            (owner, item["conversationId"], day, item["text"], item["segmentId"], key),
        )
    db.execute(
        """DELETE FROM important_points WHERE user_id=%s AND local_date=%s AND revision=1
        AND NOT bookmarked AND evidence_key IS NOT NULL AND NOT(evidence_key=ANY(%s::text[]))""",
        (owner, day, list(seen)),
    )


def rebuild(db: Connection, owner: UUID, day: date, now: datetime) -> None:
    sources = db.execute(
        """SELECT capture_timezone,quality,ai_status FROM ai_days
        WHERE user_id=%s AND local_date=%s ORDER BY id""",
        (owner, day),
    ).fetchall()
    zones = {row[0] or "Asia/Kolkata" for row in sources}
    complete = all(
        quality == "blank" or (quality == "ready" and state == "succeeded")
        for _, quality, state in sources
    )
    groups = defaultdict(list)
    actions = {}
    facts = []
    for fact, part, conversation, rev, extraction in db.execute(
        """
        SELECT f,p.id,p.conversation_id,p.revision,e.id FROM current_parts p
        LEFT JOIN ai_extractions e ON (e.user_id,e.conversation_id,e.input_version)=(p.user_id,p.conversation_id,p.revision)
          AND e.status='ready'
        CROSS JOIN LATERAL jsonb_array_elements(p.facts) WITH ORDINALITY AS parts(f,position_in_batch)
        WHERE p.user_id=%s AND (f->>'day'=%s OR f->>'category'='action_items')
        ORDER BY (f->>'capture')::timestamptz,p.transcript_id,p.first_ordinal,f->>'segmentId',position_in_batch""",
        (owner, day.isoformat()),
    ):
        fact.update(
            partId=str(part),
            conversationId=str(conversation),
            conversationVersion=rev,
            extractionId=str(extraction) if extraction else None,
        )
        if fact["category"] == "action_items":
            old = actions.get(fact["key"])
            if not old or fact["kind"] != "tentative" or old["kind"] == "tentative":
                actions[fact["key"]] = fact
        if fact["day"] == str(day):
            groups[(fact["hour"], fact["timezone"])].append(fact)
            zones.add(fact["timezone"])
            facts.append(fact)
    candidates(db, owner, actions)
    points(db, owner, day, facts)

    for h, z in db.execute(
        "SELECT hour,timezone FROM hourly_notes WHERE user_id=%s AND local_date=%s",
        (owner, day),
    ):
        if (h, z) not in groups:
            db.execute(
                "DELETE FROM hourly_notes WHERE user_id=%s AND local_date=%s AND hour=%s AND timezone=%s",
                (owner, day, h, z),
            )
    for (hour, zone), items in groups.items():
        db.execute(
            """INSERT INTO hourly_notes(user_id,local_date,hour,timezone,content)
          VALUES(%s,%s,%s,%s,%s) ON CONFLICT(user_id,local_date,hour,timezone) DO UPDATE
          SET content=excluded.content,version=hourly_notes.version+1 WHERE hourly_notes.content<>excluded.content""",
            (owner, day, hour, zone, Jsonb(items)),
        )
    hours = []
    summaries = []
    for h, z, version, items in db.execute(
        """SELECT hour,timezone,version,content FROM hourly_notes
        WHERE user_id=%s AND local_date=%s ORDER BY hour,timezone""",
        (owner, day),
    ):
        hours.append({"hour": h, "timezone": z, "version": version, "items": items})
        summaries.extend(
            item["text"] for item in items if item["category"] == "summary"
        )
    zones = zones or {"Asia/Kolkata"}
    midnight = max(
        datetime.combine(day + timedelta(days=1), time(), ZoneInfo(z)) for z in zones
    )
    closed = now >= midnight
    state = (
        "incomplete"
        if not complete or not sources and not facts
        else "ready"
        if closed
        else "pending"
    )
    generated = {
        "summary": "\n".join(dict.fromkeys(summaries)),
        "hours": hours,
        "closed": closed,
    }
    db.execute(
        """INSERT INTO daily_journals(user_id,local_date,timezone,processing_state,content,generated)
      VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT(user_id,local_date) DO UPDATE SET
        processing_state=excluded.processing_state,generated=excluded.generated,timezone=excluded.timezone,
        content=CASE WHEN daily_journals.edited_at IS NULL THEN excluded.content ELSE daily_journals.content END,
        version=daily_journals.version+1
      WHERE (daily_journals.processing_state,daily_journals.generated,daily_journals.timezone)
        IS DISTINCT FROM (excluded.processing_state,excluded.generated,excluded.timezone)""",
        (owner, day, sorted(zones)[0], state, Jsonb(generated), Jsonb(generated)),
    )
    if closed:
        db.execute(
            "DELETE FROM journal_dirty WHERE user_id=%s AND local_date=%s", (owner, day)
        )
    else:
        db.execute(
            "UPDATE journal_dirty SET run_at=%s WHERE user_id=%s AND local_date=%s",
            (midnight, owner, day),
        )


def rollup(db: Connection) -> bool:
    row = db.execute("""SELECT user_id,local_date FROM journal_dirty WHERE run_at<=clock_timestamp()
        ORDER BY run_at LIMIT 1""").fetchone()
    if row is None:
        return False
    owner, day = row
    with db.transaction():
        db.execute("SELECT ai_lock(%s)", (owner,))
        work = db.execute(
            """SELECT clock_timestamp() FROM journal_dirty
          WHERE user_id=%s AND local_date=%s AND run_at<=clock_timestamp() FOR UPDATE""",
            (owner, day),
        ).fetchone()
        if work:
            rebuild(db, owner, day, work[0])
    return True
