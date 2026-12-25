"""Fault-injection checks for the production driver. No network or real Git changes."""

import contextlib
import io
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from drill import fixture
import release


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.cfg = fixture(self.home)

    def test_config(self):
        good = self.cfg.read_text()
        release.read_config(self.cfg)
        for s in (
            good + "COMPOSE_PROJECT_NAME=x\n",
            good + "AUTH_SECRET=bad\n",
            good.replace("@db:", "@external:"),
            good.replace("pendant.example.invalid", "host.invalid:80"),
            good.replace("EXTERNAL_AI_ENABLED=false", "EXTERNAL_AI_ENABLED=true"),
        ):
            self.cfg.write_text(s)
            with self.assertRaises(RuntimeError):
                release.read_config(self.cfg)
        self.cfg.write_text(good)
        self.cfg.chmod(0o644)
        with self.assertRaises(RuntimeError):
            release.read_config(self.cfg)

    def test_lock_and_revision(self):
        with release.locked(self.home), self.assertRaises(BlockingIOError):
            with release.locked(self.home):
                self.fail()
        with self.assertRaises(RuntimeError):
            release.prepare(self.home, "main")
        with self.assertRaises(RuntimeError):
            release.prepare(self.home, "--upload-pack")

    def invoke(self, mode, stack, step=None):
        before = os.umask(0o077)
        self.addCleanup(os.umask, before)
        with (
            patch.dict(
                os.environ,
                {
                    "PENDANT_HOME": str(self.home),
                    "BACKUP_RECIPIENT": "a" * 40,
                    "CONFIRM_RELEASE": mode,
                },
            ),
            patch.object(sys, "argv", ["release.py", mode]),
            patch.object(release, "resources"),
            patch.object(release, "prepare", return_value=self.home / "fresh"),
            patch.object(release, "Stack", return_value=stack),
            patch.object(release, "verify_https") as https,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            if step == "probe":
                https.side_effect = RuntimeError()
            release.main()

    def test_gate_order_and_rollback(self):
        m = unittest.mock.Mock()
        manifest = {"db": "stable", "api": "image"}
        current = {"manifest": manifest, "path": "old"}
        release.save(self.home, {"current": current})
        (self.home / "fresh/api").mkdir(parents=True)
        (self.home / "fresh/api/Dockerfile").write_text("FROM postgres:17.12")
        m.validate.return_value = {"db": {"image": "pendant-db:fresh"}}
        m.manifest.return_value = manifest
        for step in ("build", "backup", "migration"):
            target = getattr(m, step if step != "migration" else "dc")
            target.side_effect = (
                (
                    lambda *cmd, **kw: (_ for _ in ()).throw(RuntimeError())
                    if cmd[0] == "run"
                    else ""
                )
                if step == "migration"
                else RuntimeError()
            )
            with self.assertRaises(RuntimeError):
                self.invoke("deploy", m)
            m.activate.assert_not_called()
            target.side_effect = None
        with self.assertRaises(RuntimeError):
            self.invoke("deploy", m, "probe")

        def state():
            return release.json.loads((self.home / "state.json").read_text())

        self.assertEqual(state()["current"], current)
        self.assertEqual(state()["pending"]["path"], "fresh")
        self.invoke("rollback", m)
        self.assertNotIn("pending", state())
        self.assertEqual(state()["current"], current)
        self.invoke("deploy", m)
        self.assertEqual(state()["previous"], current)
        self.invoke("rollback", m)
        self.assertEqual(state()["current"], current)

    def test_signature_and_network(self):
        stack = release.Stack(self.home, self.cfg, self.home / "models", "test")
        self.assertNotIn("DATABASE_URL", stack.env)
        services = {n: {"networks": {"private": {}}} for n in (*release.BUILT, "db")}
        services["proxy"] = {"networks": {"gateway": {}}}
        cfg = {"services": services, "networks": {"private": {"internal": True}}}
        with patch.object(
            stack, "dc", side_effect=lambda *a, **kw: release.json.dumps(cfg)
        ):
            stack.validate()
            services["db"]["ports"] = ["5432"]
            with self.assertRaises(RuntimeError):
                stack.validate()
            del services["db"]["ports"]
            services["worker"]["networks"]["edge"] = {}
            with self.assertRaises(RuntimeError):
                stack.validate()
        self.assertNotEqual(release.digest(["a", {}]), release.digest(["b", {}]))
