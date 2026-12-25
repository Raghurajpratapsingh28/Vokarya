"""Exercise release primitives on an isolated loopback-only Compose project."""

import os
import secrets
import shutil
import subprocess
import tempfile
from pathlib import Path

from release import GPG, ROOT, Stack, read_config, require, run, verify_https


def fixture(home):
    cfg = home / "production.env"
    db = secrets.token_hex(32)
    cfg.write_text(
        "\n".join(
            [
                name + "=" + secrets.token_hex(32)
                for name in (
                    "AUTH_SECRET",
                    "POSTGRES_PASSWORD",
                    "AI_DB_PASSWORD",
                    "WORKER_DB_PASSWORD",
                    "SMTP_PASSWORD",
                )
            ]
            + [
                "DATABASE_URL=postgresql://pendant_api:" + db + "@db:5432/pendant",
                "PUBLIC_DOMAIN=pendant.example.invalid",
                "SMTP_HOST=smtp.example.invalid",
                "SMTP_USER=example",
                "MAIL_FROM=otp@example.invalid",
                "NOTIFICATION_RELAY_ENABLED=false",
                "EXTERNAL_AI_ENABLED=false",
            ]
        )
        + "\n"
    )
    cfg.chmod(0o600)
    return cfg


def expected_failure(*cmd, **kwargs):
    try:
        run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **kwargs)
    except subprocess.CalledProcessError:
        return
    raise RuntimeError("Expected isolated failure")


def exercise(home):
    cfg = fixture(home)
    read_config(cfg)
    os.environ["GNUPGHOME"] = str(home / "keys")
    (home / "keys").mkdir(mode=0o700)
    run(
        GPG
        + [
            "--passphrase",
            "",
            "--quick-gen-key",
            "drill@example.invalid",
            "rsa2048",
            "encr",
            "1d",
        ]
    )
    recipient = next(
        row.split(":")[9]
        for row in run(
            GPG + ["--with-colons", "--list-keys"], capture=True
        ).splitlines()
        if row.startswith("fpr:")
    )
    proxy = home / "Caddyfile"
    proxy.write_text(
        (ROOT / "infra/Caddyfile")
        .read_text()
        .replace("{$PUBLIC_DOMAIN} {", "{$PUBLIC_DOMAIN} {\n  tls internal")
    )
    proxy.chmod(0o644)
    overlay = home / "local.yaml"
    overlay.write_text(f"""services:
  proxy:
    ports: !override ["127.0.0.1::443"]
    volumes:
      - {proxy}:/etc/caddy/Caddyfile:ro
""")
    name = "pendant-drill-" + secrets.token_hex(6)
    stack = Stack(ROOT, cfg, ROOT / "models", name, name, overlay)
    require(
        stack.validate()["proxy"]["ports"][0]["host_ip"] == "127.0.0.1",
        "Unsafe test publish",
    )

    def sql(query):
        return stack.dc(
            "exec",
            "-T",
            "db",
            "psql",
            "-XAt",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "postgres",
            "-d",
            "pendant",
            "-c",
            query,
            capture=True,
        )

    try:
        stack.build()
        manifest = stack.manifest()
        stack.up("db")
        migrate = ["run", "--rm", "--no-deps", "--pull", "never", "migrate"]
        stack.dc(*migrate)
        stack.dc(*migrate)
        stack.activate({}, manifest)
        stack.dc(
            "cp",
            "proxy:/data/caddy/pki/authorities/local/root.crt",
            str(home / "ca.crt"),
        )
        port = stack.dc("port", "proxy", "443", capture=True).split(":")[-1]

        def https():
            verify_https(
                "pendant.example.invalid:" + port,
                [
                    "--resolve",
                    f"pendant.example.invalid:{port}:127.0.0.1",
                    "--cacert",
                    str(home / "ca.crt"),
                ],
            )

        https()
        for path, code in (
            ("/health/ready", "404"),
            ("/recordings/probe.wav", "404"),
            ("/v1/recordings", "401"),
        ):
            probe = run(
                [
                    "curl",
                    "-q",
                    "--noproxy",
                    "*",
                    "--max-time",
                    "5",
                    "--silent",
                    "--show-error",
                    "--resolve",
                    f"pendant.example.invalid:{port}:127.0.0.1",
                    "--cacert",
                    str(home / "ca.crt"),
                    "--output",
                    os.devnull,
                    "--write-out",
                    "%{http_code}",
                    f"https://pendant.example.invalid:{port}{path}",
                ],
                capture=True,
            )
            require(probe == code, "Unexpected public route or missing auth")
        print("Private TLS and worker readiness passed", flush=True)
        stack.dc(
            "exec",
            "-T",
            "db",
            "psql",
            "-X",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "postgres",
            "-d",
            "pendant",
            stdin=(ROOT / "db/seed.sql").open(),
        )
        require(sql("SELECT count(*) FROM users") == "2", "Seed failed")
        stack.backup(home / "backup", recipient)
        restored = stack.restore(next((home / "backup").glob("*.gpg")))
        require(
            stack.dc(
                "exec",
                "-T",
                "db",
                "psql",
                "-XAt",
                "-U",
                "postgres",
                "-d",
                restored,
                "-c",
                "SELECT count(*) FROM users",
                capture=True,
            )
            == "2",
            "Restore verification failed",
        )
        stack.dc(
            "exec",
            "-T",
            "db",
            "psql",
            "-X",
            "-U",
            "postgres",
            "-d",
            restored,
            stdin=(ROOT / "db/test.sql").open(),
        )
        (home / "build").mkdir()
        bad = home / "bad"
        shutil.copytree(ROOT / "db", bad)
        (bad / "migrations/999_drill.sql").write_text(
            "CREATE TABLE drill_rollback(id int); SELECT 1/0;"
        )
        for path in [bad, *bad.rglob("*")]:
            path.chmod(0o755 if path.is_dir() else 0o644)
        expected_failure(
            *stack.base,
            "run",
            "--rm",
            "--no-deps",
            "-v",
            str(bad) + ":/app/db:ro",
            "migrate",
            cwd=ROOT,
            env=stack.env,
        )
        require(
            sql("SELECT to_regclass('drill_rollback') IS NULL") == "t",
            "DDL escaped rollback",
        )
        (home / "build" / "Dockerfile").write_text(
            "FROM scratch\nCOPY missing-build-input /test\n"
        )
        expected_failure(
            "docker",
            "build",
            "--network=none",
            str(home / "build"),
            cwd=ROOT,
        )
        https()
        print("Failed migration and build left the active service intact", flush=True)
        stack.dc("kill", "-s", "SIGKILL", "worker")
        stack.up("worker")
        stack.dc("restart", "db")
        stack.up("db")
        stack.dc("restart", "api", "ai")
        stack.up("worker", "ai", "api")
        require(sql("SELECT count(*) FROM users") == "2", "Restart lost state")
        # A broken replacement cannot pass readiness. Restore the verified image/config.
        rejected = home / "failure.yaml"
        rejected.write_text(
            "services:\n  api:\n    command: ['node','-e','process.exit(1)']\n    restart: 'no'\n"
        )
        expected_failure(
            *stack.base,
            "-f",
            str(rejected),
            "up",
            "--no-build",
            "--no-deps",
            "--wait",
            "--wait-timeout",
            "15",
            "api",
            cwd=ROOT,
            env=stack.env,
        )
        require(stack.manifest() == manifest, "Image changed during rollback rehearsal")
        stack.activate({}, manifest)
        https()
        run(["sh", "scripts/observe.sh", *stack.base], cwd=ROOT, env=stack.env)
        print("Recovery, rollback, encrypted restore and final HTTPS passed")
    finally:
        stack.dc("down", "--timeout", "30")
        print("Stopped disposable project. Volumes retained:", name)


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="pendant-drill-", dir="/tmp") as tmp:
        exercise(Path(tmp).resolve())
