import os
import subprocess
import sys
import unittest
from pathlib import Path

from worker import validate_config


class WorkerTest(unittest.TestCase):
    def test_limits(self):
        validate_config({})
        for env in [{"WORKER_CONCURRENCY": "2"}, {"WHISPER_DEVICE": "cuda"}]:
            with self.assertRaises(ValueError):
                validate_config(env)

    def test_terminate(self):
        path = Path(__file__).resolve().parents[1] / "worker.py"
        with subprocess.Popen(
            [sys.executable, str(path)],
            stdout=subprocess.PIPE,
            text=True,
            env={k: v for k, v in os.environ.items() if not k.startswith("PG")},
        ) as proc:
            try:
                self.assertIn("worker_idle", proc.stdout.readline())
                proc.terminate()
                out, _ = proc.communicate(timeout=5)
                self.assertIn("worker_stopped", out)
                self.assertEqual(proc.returncode, 0)
            finally:
                if proc.poll() is None:
                    proc.kill()
