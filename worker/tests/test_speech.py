"""No weights, network or speech fixtures needed. Inference is a test double."""

import tempfile
import unittest
from dataclasses import replace
from hashlib import sha256
from pathlib import Path
from threading import Event
from types import SimpleNamespace
from unittest.mock import Mock, patch
from uuid import uuid4

import numpy as np

from audio import Source, read_clip
from jobs import Job, PermanentFailure
from speech import Recognizer, Settings, select_compute
from weights import cache
from tests.speech_smoke import edits, words


def prediction(
    start: float = 0.1, end: float = 0.9, prob: float = -0.2
) -> SimpleNamespace:
    return SimpleNamespace(
        start=start, end=end, avg_logprob=prob, no_speech_prob=0.03, text="अ test"
    )


def engine(*parts: SimpleNamespace) -> Mock:
    model = Mock()
    model.transcribe.return_value = (
        parts,
        SimpleNamespace(language="hi", language_probability=0.91),
    )
    return model


class SpeechTests(unittest.TestCase):
    def test_cpu_and_offline_cache(self):
        self.assertEqual(select_compute("auto", {"int8", "float32"}), "int8")
        self.assertEqual(select_compute("auto", {"float32"}), "float32")
        with self.assertRaises(ValueError):
            select_compute("int8", {"float32"})
        for env in (
            {"WHISPER_CPU_THREADS": "0"},
            {"WHISPER_CPU_THREADS": "5"},
            {"WHISPER_MODEL": "tiny.en"},
            {"WHISPER_VAD": "yes"},
            {"WHISPER_COMPUTE_TYPE": "cuda"},
        ):
            with self.assertRaises(ValueError):
                Settings.parse(env)
        with tempfile.TemporaryDirectory() as tmp, patch("subprocess.run") as run:
            with self.assertRaises(ValueError):
                cache("tiny", Path(tmp))
            run.assert_not_called()

    def test_audio_validation_and_bounded_ffmpeg(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            job = Job(uuid4(), uuid4(), uuid4(), uuid4(), 1)
            key = f"{job.user_id}/{job.target_id}.wav"
            path = root / key
            path.parent.mkdir()
            for codec, size, code in (
                ("mulaw", 58 + 16016, 255),
                ("pcm_s16le", 44 + 32032, 0),
            ):
                source = Source(key, size, "", 1001, codec, 1)
                raw = source.header() + bytes([code]) * (size - len(source.header()))
                source = replace(source, checksum=sha256(raw).hexdigest())
                path.write_bytes(raw)
                data = read_clip(root, job, source)
                self.assertEqual(data.shape, (16016,))
                self.assertEqual(data.dtype, np.float32)
                self.assertFalse(data.any())
                for patch_values, error in (
                    (dict(checksum="0" * 64), "corrupt_audio"),
                    (dict(codec="mp3"), "unsupported_audio"),
                    (dict(storage_key="../x"), "invalid_storage_key"),
                    (dict(duration_ms=999), "too_short"),
                    (dict(duration_ms=300001), "unsupported_audio"),
                    (dict(size_bytes=size - 1), "corrupt_audio"),
                ):
                    with self.assertRaisesRegex(PermanentFailure, error):
                        read_clip(root, job, replace(source, **patch_values))
                malformed = b"FAKE" + raw[4:]
                path.write_bytes(malformed)
                with self.assertRaisesRegex(PermanentFailure, "unsupported_audio"):
                    read_clip(
                        root,
                        job,
                        replace(source, checksum=sha256(malformed).hexdigest()),
                    )
            path.rename(root / "other")
            path.symlink_to(root / "other")
            with self.assertRaisesRegex(PermanentFailure, "invalid_storage_key"):
                read_clip(root, job, source)

    def test_local_vad_skips_near_silence(self):
        model = engine(prediction())
        recognizer = Recognizer(model, "test", True)
        audio = np.zeros(16000, dtype=np.float32)
        audio[100] = 1.0 / 32768
        self.assertEqual(recognizer.transcribe(audio, 1000, Event())["status"], "blank")
        model.transcribe.assert_not_called()

    def test_silence_and_vad_preserve_timeline(self):
        model = engine(prediction())
        recognizer = Recognizer(model, "test", True)
        quiet = np.zeros(16000, dtype=np.float32)
        self.assertEqual(recognizer.transcribe(quiet, 1000, Event())["status"], "blank")
        quiet[100] = 0.0001
        with patch("faster_whisper.vad.get_speech_timestamps", return_value=[]) as vad:
            self.assertEqual(
                recognizer.transcribe(quiet, 1000, Event())["segments"], []
            )
            model.transcribe.assert_not_called()
            vad.return_value = [{"start": 90, "end": 110}]
            result = recognizer.transcribe(quiet, 1000, Event())
            self.assertIs(model.transcribe.call_args.args[0], quiet)
            self.assertEqual(result["segments"][0]["start_ms"], 100)

    def test_original_language_offsets_and_cancellation(self):
        model = engine(prediction(0.5, 1.1), prediction(-0.01, 0.2))
        recognizer = Recognizer(model, "test", False)
        audio = np.ones(16000, dtype=np.float32)
        result = recognizer.transcribe(audio, 1000, Event())
        self.assertEqual(result["language"], "hi")
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["segments"][0]["text"], prediction().text)
        self.assertEqual(
            [(s["start_ms"], s["end_ms"]) for s in result["segments"]],
            [(0, 200), (500, 1000)],
        )
        options = model.transcribe.call_args.kwargs
        self.assertEqual(options["task"], "transcribe")
        self.assertTrue(options["multilingual"])
        self.assertIsNone(options["language"])
        cancelled = Event()
        cancelled.set()
        with self.assertRaises(InterruptedError):
            recognizer.transcribe(audio, 1000, cancelled)
        self.assertEqual(model.transcribe.call_count, 1)

    def test_unexpected_script_requires_review(self):
        part = prediction()
        part.text = "test"
        model = Recognizer(engine(part), "test", False)
        result = model.transcribe(np.ones(16000), 1000, Event())
        self.assertEqual(result["status"], "low_quality")
        self.assertEqual(result["segments"][0]["text"], part.text)

    def test_quality(self):
        for parts, expected in [
            ([], "blank"),
            ([prediction(prob=-2)], "low_quality"),
            ([prediction(), prediction(2, 3)], "incomplete"),
        ]:
            r = Recognizer(engine(*parts), "test", False)
            self.assertEqual(
                r.transcribe(np.ones(16000), 1000, Event())["status"], expected
            )

    def test_accuracy_metric(self):
        self.assertEqual(edits(words("Test, अ."), words("test अ")), 0)
        self.assertEqual(edits(words("A B"), words("A C D")), 2)
