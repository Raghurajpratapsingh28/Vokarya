"""Lifecycle only. No job claims, model downloads or network calls."""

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
    stop.wait()
    print('{"event":"worker_stopped"}', flush=True)


if __name__ == "__main__":
    main()
