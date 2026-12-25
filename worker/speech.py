"""Local-only inference and the leased PostgreSQL speech handler."""

import json
import logging
from time import monotonic
import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from threading import Event
from typing import Any

import numpy as np
from psycopg import Connection
from psycopg.types.json import Jsonb

from audio import Source, read_clip
from jobs import Commit, Handler, Job, PermanentFailure
from weights import REVISIONS, ROOT, cache


@dataclass(frozen=True)
class Settings:
    model: str
    compute: str
    threads: int
    vad: bool
    models: Path
    recordings: Path

    @classmethod
    def parse(cls, env: Mapping[str, str]) -> "Settings":
        model = env.get("WHISPER_MODEL", "tiny")
        compute = env.get("WHISPER_COMPUTE_TYPE", "auto")
        threads = env.get("WHISPER_CPU_THREADS", "1")
        vad = env.get("WHISPER_VAD", "false")
        if model not in REVISIONS or compute not in {"auto", "int8", "float32"}:
            raise ValueError("Invalid CPU model or compute type")
        if threads not in {"1", "2", "3", "4"} or vad not in {"true", "false"}:
            raise ValueError("Invalid CPU or VAD setting")
        return cls(
            model,
            compute,
            int(threads),
            vad == "true",
            Path(env.get("WHISPER_MODEL_DIR", str(ROOT / "models"))),
            Path(env.get("RECORDINGS_DIR", str(ROOT / "recordings"))),
        )


def select_compute(requested: str, supported: set[str]) -> str:
    if requested == "auto":
        requested = "int8" if "int8" in supported else "float32"
    if requested not in supported:
        raise ValueError("Unsupported CPU compute type")
    return requested


class Recognizer:
    def __init__(self, engine: Any, version: str, vad: bool):
        self.engine = engine
        self.version = version
        self.vad = vad

    @classmethod
    def load(cls, settings: Settings) -> "Recognizer":
        folder = cache(settings.model, settings.models)
        os.environ.update(
            HF_HUB_OFFLINE="1",
            HF_HUB_DISABLE_TELEMETRY="1",
            OMP_NUM_THREADS=str(settings.threads),
        )
        logging.getLogger("faster_whisper").disabled = True
        import ctranslate2
        import faster_whisper

        compute = select_compute(
            settings.compute, ctranslate2.get_supported_compute_types("cpu")
        )
        engine = faster_whisper.WhisperModel(
            str(folder),
            device="cpu",
            compute_type=compute,
            cpu_threads=settings.threads,
            num_workers=1,
            local_files_only=True,
        )
        version = (
            f"Systran/faster-whisper-{settings.model}@{REVISIONS[settings.model]}"
            f"/fw-{faster_whisper.__version__}/ct2-{ctranslate2.__version__}/{compute}"
        )
        return cls(engine, version, settings.vad)

    def transcribe(self, audio: np.ndarray, duration_ms: int, cancelled: Event) -> dict:
        if cancelled.is_set():
            raise InterruptedError
        result: dict = {
            "model_version": self.version,
            "language": "und",
            "language_probability": None,
            "status": "blank",
            "segments": [],
        }
        peak = float(np.max(np.abs(audio)))
        if peak == 0:
            return result
        # VAD can skip an entire near-silent clip. Never splice out a pause,
        # move timestamps, or reject a louder brief utterance on VAD alone.
        if self.vad and peak < 0.003:
            import onnxruntime
            from faster_whisper.vad import get_speech_timestamps

            onnxruntime.disable_telemetry_events()

            if not get_speech_timestamps(
                audio, threshold=0.25, min_speech_duration_ms=0
            ):
                return result

        stream, info = self.engine.transcribe(
            audio,
            task="transcribe",
            language=None,
            multilingual=True,
            beam_size=1,
            temperature=0.0,
            condition_on_previous_text=False,
            vad_filter=False,
            without_timestamps=False,
        )
        parts = result["segments"]
        incomplete = False
        for segment in stream:
            if cancelled.is_set():
                raise InterruptedError
            text = segment.text.strip()
            if not text:
                continue
            start = max(0, round(1000 * segment.start))
            end = min(duration_ms, round(1000 * segment.end))
            if start >= end:
                incomplete = True
                continue
            if len(parts) >= 2048 or len(text) > 8192 or "\x00" in text:
                raise ValueError("Invalid model output")
            parts.append(
                {
                    "start_ms": start,
                    "end_ms": end,
                    "text": text,
                    "avg_logprob": float(segment.avg_logprob),
                    "no_speech_probability": float(segment.no_speech_prob),
                }
            )
        if parts:
            parts.sort(key=lambda p: (p["start_ms"], p["end_ms"]))
            low = all(
                p["avg_logprob"] < -1.0 or p["no_speech_probability"] > 0.6
                for p in parts
            )
            # The smallest multilingual models can identify Hindi yet emit
            # only a different script. Retain the original output for review.
            if info.language == "hi" and not any(
                "\u0900" <= char <= "\u097f" and char.isalpha()
                for part in parts
                for char in part["text"]
            ):
                low = True
            result.update(
                language=info.language or "und",
                language_probability=float(info.language_probability),
                status="incomplete"
                if incomplete
                else "low_quality"
                if low
                else "ready",
            )
        elif incomplete:
            raise ValueError("No usable timestamp")
        return result


def speech_handler(db: Connection, recognizer: Recognizer, directory: Path) -> Handler:
    def handle(job: Job, cancelled: Event) -> Commit:
        row = db.execute(
            "SELECT * FROM speech_source(%s,%s)", (job.id, job.lease_token)
        ).fetchone()
        if row is None:
            raise PermanentFailure("unsupported_source")
        source = Source(*row)
        started = monotonic()
        audio = read_clip(directory, job, source)
        result = recognizer.transcribe(audio, source.duration_ms, cancelled)

        elapsed = monotonic() - started
        print(
            json.dumps(
                {
                    "event": "speech_inference",
                    "seconds": round(elapsed, 3),
                    "rtf": round(elapsed * 1000 / source.duration_ms, 4),
                }
            ),
            flush=True,
        )

        def publish(connection: Connection, current: Job) -> bool:
            if current != job or cancelled.is_set():
                return False
            return connection.execute(
                "SELECT publish_speech(%s,%s,%s,%s)",
                (job.id, job.lease_token, source.version, Jsonb(result)),
            ).fetchone()[0]

        return publish

    return handle
