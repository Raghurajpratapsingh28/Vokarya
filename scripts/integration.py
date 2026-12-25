"""Use only a new private socket and a disposable data directory."""

import json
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
            (
                "DATABASE_URL",
                "MIGRATION_",
                "PENDANT_",
                "POSTGRES_",
                "PG",
                "WORKER_DB_",
                "AI_",
                "OPENAI_",
                "EXTERNAL_AI_",
                "SMTP",
                "NOTIFICATION_",
                "AUTH_",
                "BETTER_AUTH",
                "MAIL_",
                "CORS_",
                "TRUST_PROXY",
            )
        )
    }
    soak = "--soak" in sys.argv
    if soak:
        env["PENDANT_SOAK"] = os.getenv("SOAK_SECONDS", "120")
    speech = soak or "--smoke-transcription" in sys.argv or "--benchmark" in sys.argv
    if speech:
        if not env.get("SAMPLE"):
            raise SystemExit("Supply SAMPLE=/private/path/to/permitted.wav")
        sample = Path(env["SAMPLE"]).absolute()
        samples = sorted(sample.glob("*.wav")) if sample.is_dir() else [sample]
        if not 1 <= len(samples) <= 10 or any(
            path.is_symlink()
            or not path.is_file()
            or not 44 <= path.stat().st_size <= 9600044
            for path in samples
        ):
            raise SystemExit("Expected 1-10 permitted local v1 WAV clips")
        if soak:
            samples = samples * 2
        env["PENDANT_SPEECH_SAMPLES"] = json.dumps([str(path) for path in samples])
        env["RECORDINGS_DIR"] = str(base / "clips")
        env["WHISPER_MODEL_DIR"] = str(
            Path(env.get("WHISPER_MODEL_DIR", "models")).absolute()
        )
    runtime_password = secrets.token_hex(32)

    def connection(user, db):
        return f"postgresql://{user}@localhost:5432/{db}?host={tmp}&schema=public"

    env.update(
        PENDANT_PYTHON=sys.executable,
        PGHOST=tmp,
        PGUSER="postgres",
        PGDATABASE="pendant",
        PGPORT="5432",
        DATABASE_URL=connection(f"pendant_api:{runtime_password}", "pendant"),
        MIGRATION_USER="postgres",
        MIGRATION_PASSWORD=secrets.token_hex(32),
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
        "pg_ctl",
        "-D",
        data,
        "-l",
        base / "log",
        "-o",
        f"-h '' -k {tmp} -c log_min_error_statement=panic -c log_parameter_max_length_on_error=0 -c log_error_verbosity=terse",
        "-w",
        "start",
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
        runtime_url = env["DATABASE_URL"]
        env["DATABASE_URL"] = connection("postgres", "pendant")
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
            env["DATABASE_URL"] = runtime_url
            if soak:
                sql("ALTER ROLE pendant_worker LOGIN")
            tests = subprocess.run(
                [
                    "node",
                    "--experimental-strip-types",
                    "--test",
                    *(
                        ["--test-name-pattern=recording smoke"]
                        if "--smoke-recording" in sys.argv or speech
                        else []
                    ),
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
                    runtime_password,
                    env["MIGRATION_PASSWORD"],
                ]
            ):
                raise RuntimeError("Sensitive output in integration tests")
            print(output)
            tests.check_returncode()
            if soak:
                sys.exit(0)
            if speech:
                sql("ALTER ROLE pendant_worker LOGIN")
                run(
                    sys.executable,
                    "-m",
                    "tests.speech_smoke",
                    "benchmark" if "--benchmark" in sys.argv else "smoke",
                    cwd="worker",
                )
                sys.exit(0)
            if "--smoke-recording" in sys.argv:
                print("Authenticated recording smoke passed")
                sys.exit(0)
            run(sys.executable, "-m", "tests.queue_postgres", cwd="worker")
            run(sys.executable, "-m", "tests.speech_postgres", cwd="worker")
            run(sys.executable, "-m", "tests.ai_postgres", cwd="worker")
        env["PGDATABASE"] = "upgrade"
        run("createdb", "upgrade")
        env["DATABASE_URL"] = connection("postgres", "upgrade")
        env["MIGRATION_USER"] = ""
        env["MIGRATION_PASSWORD"] = ""
        old = base / "v1" / "db"
        for source in ("scripts/migrate.ts", "api/src/db/url.ts"):
            target = old.parent / source
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(source, target)
        (old / "migrations").mkdir(parents=True)
        shutil.copy("db/migrate.sh", old)
        shutil.copy("db/migrations/001_jobs.sql", old / "migrations")
        # Exercise a URL loaded only from a temporary .env, with no inherited PG target.
        (old.parent / ".env").write_text("DATABASE_URL=" + env["DATABASE_URL"] + "\n")
        isolated = {
            k: v
            for k, v in env.items()
            if not k.startswith(("PG", "DATABASE_URL", "MIGRATION_"))
        }
        subprocess.run(["sh", old / "migrate.sh"], env=isolated, check=True)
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
