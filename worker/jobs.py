"""Single-consumer loop. All queue transitions use the database clock."""

import json
import os
from collections.abc import Callable, Mapping
from concurrent.futures import ThreadPoolExecutor, wait
from dataclasses import dataclass
from pathlib import Path
from threading import Event
from time import monotonic
from uuid import UUID

from psycopg import Connection, Rollback

root = Path(__file__).resolve().parent
if not (root / "contracts").exists():
    root = root.parent
CONTRACT = json.loads((root / "contracts/jobs.json").read_text())
POLICY = CONTRACT["x-policy"]
TYPES = CONTRACT["properties"]["type"]["enum"]


@dataclass(frozen=True)
class Job:
    id: UUID
    user_id: UUID
    target_id: UUID
    lease_token: UUID
    attempts: int


# Result writers check the live lease before writing. The final conditional
# completion is a second fence. Losing it rolls back the whole transaction.
Commit = Callable[[Connection, Job], bool | None]
Handler = Callable[[Job, Event], Commit]


class PermanentFailure(Exception):
    """Invalid input which will not improve with retries."""

    def __init__(self, reason: str | None = None):
        self.reason = reason


def pulse() -> None:
    """Only a working loop or a live lease extends container readiness."""
    if name := os.environ.get("PENDANT_HEALTH_FILE"):
        path = Path(name)
        tmp = path.with_suffix(".next")
        tmp.write_text(str(monotonic()))
        tmp.replace(path)


class Queue:
    def __init__(self, connection: Connection):
        if not connection.autocommit:
            raise ValueError("queue requires autocommit")
        self.db = connection

    def recover(self) -> int:
        return self.db.execute("SELECT recover_jobs()").fetchone()[0]

    def claim(self, kind: str) -> Job | None:
        if kind not in TYPES:
            raise ValueError("unknown job type")
        row = self.db.execute("SELECT * FROM claim_job(%s)", (kind,)).fetchone()
        return Job(*row) if row else None

    def heartbeat(self, job: Job) -> bool:
        return self.db.execute(
            "SELECT heartbeat_job(%s,%s)", (job.id, job.lease_token)
        ).fetchone()[0]

    def finish(self, job: Job, outcome: str, commit: Commit | None = None) -> bool:
        if outcome == "succeeded" and commit is None:
            raise ValueError("completion requires a result writer")
        with self.db.transaction():
            if (
                outcome == "succeeded"
                and commit is not None
                and commit(self.db, job) is False
            ):
                raise Rollback()
            won = self.db.execute(
                "SELECT finish_job(%s,%s,%s)", (job.id, job.lease_token, outcome)
            ).fetchone()[0]
            if not won:
                raise Rollback()
            return True
        return False

    def process(self, job: Job, handler: Handler, stop: Event) -> None:
        cancelled = Event()
        with ThreadPoolExecutor(max_workers=1) as executor:
            task = executor.submit(handler, job, cancelled)
            deadline = monotonic() + POLICY["heartbeatSeconds"]
            try:
                while not task.done():
                    if stop.is_set():
                        cancelled.set()
                        self.finish(job, "retry")
                        return
                    if wait([task], timeout=1).done:
                        break
                    if monotonic() >= deadline:
                        if not self.heartbeat(job):
                            return
                        pulse()
                        deadline = monotonic() + POLICY["heartbeatSeconds"]
                try:
                    commit = task.result()
                except PermanentFailure as exc:
                    if exc.reason is None:
                        self.finish(job, "failed")
                    else:
                        self.db.execute(
                            "SELECT fail_speech(%s,%s,%s)",
                            (job.id, job.lease_token, exc.reason),
                        )
                except Exception:
                    self.finish(job, "retry")
                else:
                    if stop.is_set() or not callable(commit):
                        self.finish(job, "retry")
                    else:
                        try:
                            self.finish(job, "succeeded", commit)
                        except Exception:
                            # No result or exception text in logs. A broken connection
                            # falls through to lease recovery on the next poll.
                            self.finish(job, "retry")
            finally:
                cancelled.set()

    def run(self, handlers: Mapping[str, Handler], stop: Event) -> None:
        while not stop.is_set():
            self.recover()
            pulse()
            for kind, handler in handlers.items():
                if stop.is_set():
                    return
                job = self.claim(kind)
                if job:
                    self.process(job, handler, stop)
                    break
            else:
                stop.wait(2 if handlers else POLICY["heartbeatSeconds"])
