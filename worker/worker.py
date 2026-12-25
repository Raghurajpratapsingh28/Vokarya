"""Recover expired leases. Register real handlers when adapters are available."""

import os
import signal
from collections.abc import Mapping
from threading import Event


def validate_config(env: Mapping[str, str]) -> None:
    if env.get("WORKER_CONCURRENCY", "1") != "1":
        raise ValueError("WORKER_CONCURRENCY must be 1")
    if env.get("WHISPER_DEVICE", "cpu") != "cpu":
        raise ValueError("WHISPER_DEVICE must be cpu")


def main() -> None:
    validate_config(os.environ)
    stop = Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())
    print('{"event":"worker_idle"}', flush=True)
    if not os.environ.get("PGHOST"):
        stop.wait()
    else:
        import psycopg
        from jobs import Queue

        while not stop.is_set():
            try:
                with psycopg.connect(
                    autocommit=True,
                    connect_timeout=5,
                    options="-c statement_timeout=5000 -c lock_timeout=2000",
                ) as db:
                    print('{"event":"queue_ready","handlers":0}', flush=True)
                    Queue(db).run({}, stop)
            except psycopg.Error:
                print('{"event":"queue_connection_error"}', flush=True)
                stop.wait(5)
    print('{"event":"worker_stopped"}', flush=True)


if __name__ == "__main__":
    main()
