"""Single-model, single-claim speech worker. No external provider credentials."""

import json
import os
import signal
from collections.abc import Mapping
from threading import Event

import psycopg
from jobs import Queue
from speech import Settings, Recognizer, speech_handler


def validate_config(env: Mapping[str, str]) -> Settings:
    if env.get("WORKER_CONCURRENCY", "1") != "1":
        raise ValueError("WORKER_CONCURRENCY must be 1")
    if env.get("WHISPER_DEVICE", "cpu") != "cpu":
        raise ValueError("WHISPER_DEVICE must be cpu")
    return Settings.parse(env)


def main() -> None:
    settings = validate_config(os.environ)
    stop = Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())
    if not os.environ.get("PGHOST"):
        print('{"event":"worker_idle"}', flush=True)
        stop.wait()
    recognizer = None
    while not stop.is_set():
        if recognizer is None:
            try:
                recognizer = Recognizer.load(settings)
            except Exception:
                print('{"event":"model_unavailable"}', flush=True)

        try:
            with psycopg.connect(
                autocommit=True,
                connect_timeout=5,
                options="-c statement_timeout=5000 -c lock_timeout=2000",
            ) as db:
                if recognizer is None:
                    # Keep Phase 3 lease recovery alive while the offline cache is being staged.
                    Queue(db).recover()
                    stop.wait(30)
                    continue
                print(
                    json.dumps(
                        {
                            "event": "queue_ready",
                            "handlers": 1,
                            "model": recognizer.version,
                        }
                    ),
                    flush=True,
                )
                Queue(db).run(
                    {"transcribe": speech_handler(db, recognizer, settings.recordings)},
                    stop,
                )
        except psycopg.Error:
            print('{"event":"queue_connection_error"}', flush=True)
            stop.wait(5)
    print('{"event":"worker_stopped"}', flush=True)


if __name__ == "__main__":
    main()
