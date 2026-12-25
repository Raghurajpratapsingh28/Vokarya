"""Disposable integration only. Real local decoding and queue, deterministic inference."""

import os
import sys
from pathlib import Path
from threading import Event
from uuid import UUID

import psycopg
from ai.journal import rollup
from ai.provider import Config
from ai.worker import claim, handler
from jobs import Queue
from speech import Recognizer, speech_handler
from tests.ai_cases import CASES, DeterministicProvider, replay
from tests.test_speech import engine, prediction


def process(owner: UUID) -> None:
    if os.getenv("NODE_ENV") != "test" or not os.environ["PGHOST"].startswith(
        "/tmp/pendant-"
    ):
        raise RuntimeError("Use make integration")
    with psycopg.connect(autocommit=True) as admin:
        admin.execute("ALTER ROLE pendant_worker LOGIN")
        admin.execute("ALTER ROLE pendant_ai LOGIN")
        admin.execute(
            "UPDATE jobs SET next_run_at=now()+interval '1 day' WHERE user_id<>%s AND status='queued'",
            (owner,),
        )
    with psycopg.connect(user="pendant_worker", autocommit=True) as db:
        queue = Queue(db)
        part = prediction()
        part.text = CASES[0].text
        model = engine(part)
        model.transcribe.return_value[1].language = "en"
        speech = speech_handler(
            db,
            Recognizer(model, "synthetic", False),
            Path(os.environ["PGHOST"]) / "memory",
        )
        while job := queue.claim("transcribe"):
            assert job.user_id == owner
            queue.process(job, speech, Event())
    with (
        psycopg.connect(user="pendant_ai", autocommit=True) as db,
        psycopg.connect(user="pendant_ai", autocommit=True) as control,
    ):
        notes = handler(db, Config.parse({}), DeterministicProvider(replay))
        while job := claim(control):
            assert job.user_id == owner
            Queue(control).process(job, notes, Event())
        for _ in range(100):
            if not rollup(db):
                return
        raise AssertionError("Unfinished projection")


if __name__ == "__main__":
    process(UUID(sys.argv[1]))
