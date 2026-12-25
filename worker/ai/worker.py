"""Text-only, single-claim consumer. Provider calls never hold a database lock."""

import json
import os
import signal
from dataclasses import asdict
from threading import Event
from uuid import UUID

import psycopg
from psycopg import Connection
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from ai.journal import rollup
from ai.provider import Config, OpenAIProvider, Provider, Reply, Unavailable
from ai.schema import VERSION, Unsupported, packet, validate
from jobs import Job, Queue, Commit, Handler, pulse


def event(name: str) -> None:
    print(json.dumps({"event": name}), flush=True)


def claim(db: Connection) -> Job | None:
    row = db.execute("SELECT * FROM ai_claim()").fetchone()
    return Job(*row) if row else None


def current(db: Connection, job: Job) -> int | None:
    return db.execute("SELECT ai_guard(%s,%s)", (job.id, job.lease_token)).fetchone()[0]


def defer(db: Connection, job: Job, reason: str, delay: int = 0) -> Commit:
    db.execute("SELECT ai_delay(%s,%s,%s,%s)", (job.id, job.lease_token, delay, reason))
    event("ai_" + reason)
    return discard


def discard(_db: Connection, _job: Job) -> bool:
    return False


def reserve(db: Connection, job: Job, config: Config, payload: str) -> UUID | None:
    amount = config.reserve(payload)
    with db.transaction():
        db.execute("SELECT ai_lock(%s)", (job.user_id,))
        if not current(db, job):
            return None
        total = db.execute(
            """SELECT coalesce(sum(coalesce(charged_micros,reserved_micros)),0)
          FROM ai_usage WHERE user_id=%s AND created_at>=date_trunc('month',now(),'UTC')""",
            (job.user_id,),
        ).fetchone()[0]
        if total + amount > config.limit:
            defer(db, job, "budget", 3600)
            return None
        if total * 100 < config.warn * config.limit <= (total + amount) * 100:
            event("ai_budget_warning")
        return db.execute(
            """INSERT INTO ai_usage(user_id,job_id,model,prompt_version,reserved_micros,rates)
            VALUES(%s,%s,%s,%s,%s,%s) RETURNING id""",
            (
                job.user_id,
                job.id,
                config.model,
                VERSION,
                amount,
                Jsonb([str(r) for r in config.rates]),
            ),
        ).fetchone()[0]


def settle(
    db: Connection,
    job: Job,
    request: UUID,
    config: Config,
    reply: Reply | None = None,
    rejected: bool = False,
) -> None:
    # A stale or invalid reply may still have incurred charges. Keep usage independent.
    cost = config.cost(reply.usage) if reply else 0 if rejected else None
    state = "measured" if reply else "rejected" if rejected else "unknown"
    db.execute(
        """UPDATE ai_usage SET state=%s,charged_micros=%s,usage=%s,model=coalesce(%s,model)
      WHERE user_id=%s AND job_id=%s AND id=%s AND state='reserved'""",
        (
            state,
            cost,
            Jsonb(asdict(reply.usage)) if reply else None,
            reply.model if reply else None,
            job.user_id,
            job.id,
            request,
        ),
    )


def publish(db: Connection, job: Job, config: Config) -> bool:
    db.execute("SELECT ai_lock(%s)", (job.user_id,))
    revision = current(db, job)
    if (
        not revision
        or db.execute(
            "SELECT FROM ai_input(%s,%s) LIMIT 1", (job.id, job.lease_token)
        ).fetchone()
    ):
        return False
    # The immutable part references are the manifest of this conversation revision.
    rows = db.execute(
        """SELECT p.id,p.facts,u.usage FROM current_parts p JOIN ai_usage u
      ON (u.user_id,u.id)=(p.user_id,p.usage_id)
      WHERE p.user_id=%s AND p.conversation_id=%s AND p.revision=%s
      ORDER BY p.capture_start_at,p.transcript_id,p.first_ordinal""",
        (job.user_id, job.target_id, revision),
    ).fetchall()
    if not rows:
        raise ValueError("No source")
    totals = {key: sum(row[2][key] for row in rows) for key in rows[0][2]}
    titles = [
        f
        for _, facts, _ in rows
        for f in facts
        if f["category"] == "conversation_title"
    ]
    manifest = {
        "partIds": [str(row[0]) for row in rows],
        "title": titles[0] if titles else None,
    }
    db.execute(
        """INSERT INTO ai_extractions(user_id,conversation_id,input_version,model,prompt_version,status,structured_result,token_usage)
      VALUES(%s,%s,%s,%s,%s,'ready',%s,%s)
      ON CONFLICT(conversation_id,input_version,model,prompt_version) DO NOTHING""",
        (
            job.user_id,
            job.target_id,
            revision,
            config.model,
            VERSION,
            Jsonb(manifest),
            Jsonb(totals),
        ),
    )
    return True


def handler(db: Connection, config: Config, provider: Provider) -> Handler:
    def extract(job: Job, stop: Event) -> Commit:
        while not stop.is_set():
            if not current(db, job):
                return defer(db, job, "stale")
            rows = [
                row[0]
                for row in db.execute(
                    "SELECT * FROM ai_input(%s,%s)", (job.id, job.lease_token)
                )
            ]
            if not rows:
                return (
                    lambda connection, item: publish(connection, item, config)
                    if item == job and not stop.is_set()
                    else False
                )
            while len(rows) > 1 and len(packet(rows).encode()) > 36000:
                rows.pop()
            payload = packet(rows)
            if len(payload.encode()) > 36000:
                return defer(db, job, "configuration")
            request = reserve(db, job, config, payload)
            if not request:
                return discard
            # No waiting, backoff, or SDK retries between this consent check and dispatch.
            if stop.is_set() or not current(db, job):
                settle(db, job, request, config, rejected=True)
                return discard
            try:
                reply = provider.extract(payload)
            except Unavailable as err:
                settle(db, job, request, config, rejected=err.rejected)
                return defer(
                    db, job, "configuration" if err.permanent else "provider", err.delay
                )
            settle(db, job, request, config, reply)
            try:
                facts = validate(reply.output, rows)
            except ValidationError:
                return defer(db, job, "invalid_output")
            except Unsupported:
                return defer(db, job, "unsupported_evidence")
            with db.transaction():
                db.execute("SELECT ai_lock(%s)", (job.user_id,))
                if (
                    stop.is_set()
                    or not current(db, job)
                    or not Queue(db).heartbeat(job)
                ):
                    return discard
                db.execute(
                    """INSERT INTO ai_parts(user_id,transcript_id,first_ordinal,last_ordinal,facts,usage_id)
                  VALUES(%s,%s,%s,%s,%s,%s)""",
                    (
                        job.user_id,
                        rows[0]["transcript"],
                        rows[0]["ordinal"],
                        rows[-1]["ordinal"],
                        Jsonb(facts),
                        request,
                    ),
                )
        return discard

    return extract


def main() -> None:
    stop = Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: stop.set())
    enabled = os.environ.get("EXTERNAL_AI_ENABLED", "false")
    if enabled not in {"true", "false"}:
        raise ValueError("Invalid operator flag")
    provider = None
    if enabled == "true":
        try:
            config = Config.parse(os.environ)
            provider = OpenAIProvider(
                os.environ.get("OPENAI_API_KEY", ""), config.model
            )
        except ValueError:
            event("ai_configuration_error")
            raise SystemExit(1) from None
    if not os.environ.get("PGHOST"):
        raise ValueError("PGHOST required")
    event("ai_enabled" if provider else "local_journals_only")
    options = "-c timezone=UTC -c statement_timeout=10000 -c lock_timeout=2000"
    while not stop.is_set():
        try:
            with (
                psycopg.connect(
                    autocommit=True, connect_timeout=5, options=options
                ) as control,
                psycopg.connect(
                    autocommit=True, connect_timeout=5, options=options
                ) as db,
            ):
                queue = Queue(control)
                while not stop.is_set():
                    refreshed = rollup(db)
                    pulse()
                    if provider:
                        queue.recover()
                        job = claim(control)
                        if job:
                            queue.process(job, handler(db, config, provider), stop)
                            continue
                    stop.wait(0.2 if refreshed else 5)
        except Exception:
            event("ai_worker_error")
            stop.wait(5)


if __name__ == "__main__":
    main()
