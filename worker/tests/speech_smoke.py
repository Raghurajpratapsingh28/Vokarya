"""Opt-in real model smoke and benchmark on the socket-only upload test cluster."""

import json
import os
import platform
import resource
import subprocess
import sys
import time
import unicodedata
from pathlib import Path
from threading import Event

import psycopg
from jobs import Queue
from speech import Recognizer, Settings, speech_handler


def words(text: str) -> list[str]:
    return "".join(
        " " if unicodedata.category(c).startswith("P") else c
        for c in unicodedata.normalize("NFC", text).casefold()
    ).split()


def edits(reference: list[str], hypothesis: list[str]) -> int:
    previous = list(range(len(hypothesis) + 1))
    for i, word in enumerate(reference, 1):
        row = [i]
        for j, candidate in enumerate(hypothesis, 1):
            row.append(
                min(row[-1] + 1, previous[j] + 1, previous[j - 1] + (word != candidate))
            )
        previous = row
    return previous[-1]


def backlog(admin: psycopg.Connection) -> int:
    return admin.execute(
        "SELECT count(*) FROM jobs WHERE type='transcribe' AND status IN ('queued','running')"
    ).fetchone()[0]


def benchmark(admin: psycopg.Connection, samples: list[Path]) -> None:
    config = Settings.parse(os.environ)
    before = backlog(admin)
    loaded = time.monotonic()
    model = Recognizer.load(config)
    load_time = time.monotonic() - loaded
    with psycopg.connect(user="pendant_worker", autocommit=True) as db:
        queue = Queue(db)
        handler = speech_handler(db, model, config.recordings)
        start, cpu = time.monotonic(), time.process_time()
        for _ in range(before):
            job = queue.claim("transcribe")
            assert job
            queue.process(job, handler, Event())
        elapsed, used = time.monotonic() - start, time.process_time() - cpu
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    rows = admin.execute("""SELECT r.sequence,r.duration_ms,t.status,
        string_agg(s.text,' ' ORDER BY s.ordinal),t.language
        FROM recordings r JOIN transcripts t ON (r.user_id,r.id)=(t.user_id,t.recording_id)
        LEFT JOIN transcript_segments s ON (s.user_id,s.transcript_id)=(t.user_id,t.id)
        GROUP BY r.id,t.id ORDER BY r.sequence""").fetchall()
    assert len(rows) == before == len(samples) and not backlog(admin)
    duration = sum(r[1] for r in rows) / 1000
    errors = count = 0
    for index, _, _, text, _ in rows:
        reference = samples[index].with_suffix(".txt")
        if (
            reference.is_file()
            and not reference.is_symlink()
            and reference.stat().st_size <= 65536
        ):
            tokens = words(reference.read_text())
            if tokens:
                errors += edits(tokens, words(text or ""))
                count += len(tokens)
    print(
        json.dumps(
            dict(
                model=model.version,
                arch=platform.machine(),
                threads=config.threads,
                vad=config.vad,
                load_seconds=round(load_time, 3),
                recorded_seconds=duration,
                processing_seconds=round(elapsed, 3),
                rtf=round(elapsed / duration, 4),
                cpu_seconds=round(used, 3),
                cpu_percent=round(used * 100 / elapsed, 1),
                peak_rss_mib=round(
                    peak / (1048576 if sys.platform == "darwin" else 1024), 1
                ),
                backlog_before=before,
                backlog_after=backlog(admin),
                ready=sum(r[2] == "ready" for r in rows),
                languages=sorted(row[4] for row in rows),
                reference_words=count,
                wer=round(errors / count, 4) if count else None,
            )
        )
    )


def smoke(admin: psycopg.Connection, count: int) -> None:
    assert backlog(admin) == count
    env = {
        k: v
        for k, v in os.environ.items()
        if k.startswith(("WHISPER_", "PG", "RECORDINGS_DIR", "PATH", "HOME"))
    }
    env["PGUSER"] = "pendant_worker"
    with subprocess.Popen([sys.executable, "worker.py"], env=env) as proc:
        try:
            deadline = time.monotonic() + 300 * count
            while backlog(admin):
                if proc.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError("Worker stopped or timed out")
                time.sleep(0.2)
            completed = admin.execute("""SELECT count(*) FROM jobs j JOIN recordings r ON (j.user_id,j.recording_id)=(r.user_id,r.id)
                JOIN transcripts t ON (t.user_id,t.recording_id)=(r.user_id,r.id)
                JOIN conversation_recordings m ON (m.user_id,m.transcript_id)=(t.user_id,t.id)
                WHERE j.status='succeeded' AND t.version=1 AND t.status='ready' AND t.language<>'und'
                  AND t.language_probability BETWEEN 0 AND 1 AND t.model_version LIKE 'Systran/%'
                  AND (SELECT bool_and(s.capture_start_at=r.capture_start_at + s.start_offset_ms*interval '1 millisecond'
                       AND s.capture_end_at=r.capture_start_at + s.end_offset_ms*interval '1 millisecond'
                       AND s.end_offset_ms<=r.duration_ms AND length(s.text)>0 AND s.speaker_label IS NULL
                       AND s.avg_logprob IS NOT NULL AND s.no_speech_probability IS NOT NULL)
                       FROM transcript_segments s WHERE s.transcript_id=t.id AND s.user_id=t.user_id)""").fetchone()[
                0
            ]
            assert completed == count
            assert not admin.execute(
                "SELECT 1 FROM jobs WHERE type='extract'"
            ).fetchone()
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=30)
            except subprocess.TimeoutExpired:
                proc.kill()
                raise
        assert proc.returncode == 0
    print(f"Real authenticated speech smoke passed for {count} recording(s)")


if __name__ == "__main__":
    if os.environ.get("NODE_ENV") != "test" or not os.environ["PGHOST"].startswith(
        "/tmp/pendant-"
    ):
        raise RuntimeError("Use make smoke-transcription or make benchmark")
    samples = [Path(p) for p in json.loads(os.environ["PENDANT_SPEECH_SAMPLES"])]
    with psycopg.connect(autocommit=True) as admin:
        if sys.argv[1] == "benchmark":
            benchmark(admin, samples)
        else:
            smoke(admin, len(samples))
