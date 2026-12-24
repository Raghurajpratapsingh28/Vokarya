"""Use only a new private socket and a disposable data directory."""

import os
import secrets
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

with tempfile.TemporaryDirectory(prefix="pendant-", dir="/tmp") as tmp:
    base = Path(tmp)
    data = base / "data"
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(
            ("PG", "SMTP", "AUTH_", "BETTER_AUTH", "MAIL_", "CORS_", "TRUST_PROXY")
        )
    }
    env.update(
        PGHOST=tmp,
        PGUSER="postgres",
        PGDATABASE="pendant",
        PGPORT="5432",
        API_DB_PASSWORD=secrets.token_hex(32),
        AUTH_SECRET=secrets.token_hex(32),
        NODE_ENV="test",
    )

    def run(*cmd, **kwargs):
        return subprocess.run(cmd, env=env, check=True, text=True, **kwargs)

    def sql(stmt):
        return run(
            "psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-c", stmt, capture_output=True
        ).stdout.strip()

    run(
        "initdb",
        "-U",
        "postgres",
        "--auth-local=trust",
        "--auth-host=reject",
        "-D",
        data,
        stdout=subprocess.DEVNULL,
    )
    run(
        "pg_ctl", "-D", data, "-l", base / "log", "-o", f"-h '' -k {tmp}", "-w", "start"
    )
    try:
        run("createdb", "pendant")
        run("sh", "db/migrate.sh")
        run("sh", "db/migrate.sh")
        run("psql", "-X", "-f", "db/test.sql")
        run("psql", "-X", "-f", "db/seed.sql")
        run("psql", "-X", "-f", "db/seed.sql")
        if sql("SELECT count(*) FROM user_settings") != "2":
            raise RuntimeError("Seed settings failed")
        env["PENDANT_INTROSPECTION_URL"] = (
            f"postgresql://postgres@localhost:5432/pendant?host={tmp}"
        )
        if "--write" in sys.argv:
            run("node_modules/.bin/prisma", "db", "pull")
        else:
            run(
                "node_modules/.bin/prisma",
                "migrate",
                "diff",
                "--from-config-datasource",
                "--to-schema",
                "prisma/schema.prisma",
                "--exit-code",
            )
        if "--write" not in sys.argv:
            tests = subprocess.run(
                [
                    "node",
                    "--experimental-strip-types",
                    "--test",
                    "api/integration/security.test.ts",
                ],
                env=env,
                text=True,
                capture_output=True,
            )
            output = tests.stdout + tests.stderr
            if any(
                marker in output
                for marker in [
                    "@example.invalid",
                    "Test Person",
                    "My pendant",
                    "Bearer ",
                    env["AUTH_SECRET"],
                    env["API_DB_PASSWORD"],
                ]
            ):
                raise RuntimeError("Sensitive output in integration tests")
            print(output)
            tests.check_returncode()
        env["PGDATABASE"] = "upgrade"
        run("createdb", "upgrade")
        old = base / "v1"
        (old / "migrations").mkdir(parents=True)
        shutil.copy("db/migrate.sh", old)
        shutil.copy("db/migrations/001_jobs.sql", old / "migrations")
        run("sh", old / "migrate.sh")
        key = sql(
            "INSERT INTO jobs(user_id,type,target_id,idempotency_key) VALUES(gen_random_uuid(),'transcribe',gen_random_uuid(),'legacy') RETURNING id"
        )[0:36]
        run("sh", "db/migrate.sh")
        run("sh", "db/migrate.sh")
        if sql("SELECT id FROM jobs WHERE idempotency_key='legacy'") != key:
            raise RuntimeError("Legacy row lost")
        run("psql", "-X", "-f", "db/test.sql")
        shutil.copytree("db/migrations", old / "migrations", dirs_exist_ok=True)
        with (old / "migrations/001_jobs.sql").open("a") as f:
            f.write("-- drift\n")
        result = subprocess.run(
            ["sh", old / "migrate.sh"], env=env, text=True, capture_output=True
        )
        if result.returncode == 0 or "Missing or modified" not in result.stderr:
            raise RuntimeError("Drift check failed")
        print(
            "Clean, repeat, constraints, seeds, legacy upgrade and drift checks passed"
        )
    finally:
        run("pg_ctl", "-D", data, "-m", "fast", "-w", "stop")
