"""Manual host-side release manager for one private, bundled Compose stack."""

import argparse
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
APPS = ("api", "worker", "ai", "proxy")
BUILT = ("migrate", *APPS)
SHA = re.compile("[a-f0-9]{40}")
DOMAIN = re.compile(
    r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}"
)
GPG = [
    "gpg",
    "--no-options",
    "--batch",
    "--no-auto-key-locate",
    "--no-auto-key-retrieve",
]


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def run(args, *, capture=False, **kwargs):
    result = subprocess.run(
        args,
        check=True,
        stdout=subprocess.PIPE if capture else kwargs.pop("stdout", None),
        text=True,
        **kwargs,
    )
    return (result.stdout or "").strip()


def digest(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True).encode()).hexdigest()


def safe_env():
    # Shell values must never override the protected production file.
    return {
        key: os.environ[key]
        for key in (
            "PATH",
            "HOME",
            "LANG",
            "SSH_AUTH_SOCK",
            "GNUPGHOME",
            "XDG_RUNTIME_DIR",
        )
        if key in os.environ
    }


def read_config(path):
    require(
        path.is_file()
        and not path.is_symlink()
        and path.stat().st_uid == os.getuid()
        and not path.stat().st_mode & 0o077,
        "Use an operator-owned, private production file",
    )
    allowed = set(
        re.findall(
            r"(?m)^(?:# )?([A-Z][A-Z0-9_]*)=", (ROOT / ".env.example").read_text()
        )
    )
    values = {}
    for line in path.read_text().splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        key, sep, value = line.partition("=")
        require(
            sep
            and key in allowed
            and key not in values
            and not re.search(r"""[\s"'$#\\\x00-\x1f]""", value),
            "Unexpected or unsafe env entry",
        )
        values[key] = value
    url = re.fullmatch(
        r"postgresql://pendant_api:([0-9a-f]{64})@db:5432/pendant(?:\?schema=public)?",
        values.get("DATABASE_URL", ""),
    )
    require(
        url
        and not values.get("MIGRATION_USER")
        and not values.get("MIGRATION_PASSWORD"),
        "Use bundled limited login only",
    )
    secrets = [url[1]] + [
        values.get(k, "")
        for k in (
            "POSTGRES_PASSWORD",
            "AUTH_SECRET",
            "WORKER_DB_PASSWORD",
            "AI_DB_PASSWORD",
        )
    ]
    require(
        all(re.fullmatch("[a-f0-9]{64}", s) and len(set(s)) >= 10 for s in secrets)
        and len(set(secrets)) == len(secrets),
        "Use independent random 32-byte hex secrets",
    )
    for key in ("PUBLIC_DOMAIN", "SMTP_HOST"):
        require(DOMAIN.fullmatch(values.get(key, "")), "Expected DNS names")
    require(
        values.get("SMTP_USER")
        and values.get("SMTP_PASSWORD")
        and re.fullmatch(r"[^<>@,]+@[^<>@,]+", values.get("MAIL_FROM", "")),
        "SMTP required",
    )
    for flag, secret in (
        ("EXTERNAL_AI_ENABLED", "OPENAI_API_KEY"),
        ("NOTIFICATION_RELAY_ENABLED", "NOTIFICATION_RELAY_KEY"),
    ):
        enabled = values.get(flag, "false")
        require(
            enabled in ("true", "false")
            and (enabled == "true") == bool(values.get(secret)),
            "Supply optional credentials only with an explicit enable switch",
        )
    secrets.extend(
        values[k]
        for k in ("SMTP_PASSWORD", "OPENAI_API_KEY", "NOTIFICATION_RELAY_KEY")
        if values.get(k)
    )
    require(len(set(secrets)) == len(secrets), "Credential reuse")
    require(
        values.get("WHISPER_MODEL", "tiny") in ("tiny", "base")
        and values.get("WHISPER_CPU_THREADS", "1") == "1",
        "Expected one CPU thread",
    )
    return values


@contextlib.contextmanager
def locked(home):
    require(
        home.is_absolute()
        and home.resolve() == home
        and home.is_dir()
        and home.stat().st_uid == os.getuid()
        and not home.stat().st_mode & 0o077,
        "Use an operator-owned mode 0700 release directory",
    )
    with (home / "release.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def resources(home):
    require(
        platform.system() == "Linux" and platform.machine() == "aarch64",
        "Expected Linux ARM64",
    )
    mem = {
        line.split(":")[0]: int(line.split()[1])
        for line in Path("/proc/meminfo").read_text().splitlines()
    }
    require(
        mem["MemTotal"] >= 5 * 1024**2 and mem["MemAvailable"] >= 3800 * 1024,
        "Insufficient RAM",
    )
    docker_root = Path(
        run(["docker", "info", "--format", "{{.DockerRootDir}}"], capture=True)
    )
    for path in [home, docker_root]:
        require(
            shutil.disk_usage(path).free >= 8 * 1024**3,
            "Need 8 GiB free for release and rollback",
        )
    require(
        run(["node", "--version"], capture=True) == "v22.24.0"
        and run(["npm", "--version"], capture=True) == "10.9.9"
        and sys.version_info[:2] == (3, 13),
        "Check the release toolchain",
    )


class Stack:
    def __init__(
        self, source, config, models, tag, project="pendant-prod", overlay=None
    ):
        self.source = source
        self.tag = tag
        self.env = dict(
            safe_env(),
            RELEASE_ID=tag,
            PENDANT_MODELS=str(models),
            COMPOSE_PARALLEL_LIMIT="1",
            DOCKER_DEFAULT_PLATFORM="linux/arm64",
        )
        self.base = [
            "docker",
            "compose",
            "-p",
            project,
            "--env-file",
            str(config),
            "-f",
            "compose.yaml",
            "-f",
            "compose.prod.yaml",
        ]
        if overlay:
            self.base.extend(("-f", str(overlay)))

    def dc(self, *args, **kw):
        return run(self.base + list(args), cwd=self.source, env=self.env, **kw)

    def validate(self):
        self.dc("config", "--quiet")
        cfg = json.loads(self.dc("config", "--format", "json", capture=True))
        services = cfg["services"]
        require(
            set(services) == set(BUILT) | {"db"}
            and cfg["networks"]["private"]["internal"],
            "Unexpected production topology",
        )
        for name, s in services.items():
            require(name == "proxy" or not s.get("ports"), "Unexpected published port")
            require(
                name in ("worker", "api")
                or not any(m["target"] == "/recordings" for m in s.get("volumes", [])),
                "Unexpected audio mount",
            )
            if name in ("db", "worker", "migrate"):
                require(set(s["networks"]) == {"private"}, "Unexpected egress")
        require(
            "private" not in services["proxy"]["networks"],
            "Proxy cannot join database network",
        )
        return services

    def manifest(self):
        services = self.validate()
        result = {}
        for name, s in services.items():
            image = s["image"]
            ident = run(
                [
                    "docker",
                    "image",
                    "inspect",
                    image,
                    "--format",
                    "{{.Os}}/{{.Architecture}} {{.Id}}",
                ],
                capture=True,
            )
            require(ident.startswith("linux/arm64 "), "Unexpected image platform")
            definition = {k: v for k, v in s.items() if k not in ("build", "image")}
            result[name] = digest([definition, ident])
        return result

    def build(self):
        # Bake can build independent targets in parallel even with a Compose
        # request limit. Keep the Go build separate on the single-OCPU host.
        self.dc("build", "proxy")
        self.dc("build", "db", "migrate")
        for service in ("worker", "ai", "api"):
            self.dc("build", service)
        cmd = ["run", "--rm", "--no-deps", "--pull", "never"]
        self.dc(*cmd, "proxy", "caddy", "validate", "--config", "/etc/caddy/Caddyfile")
        self.dc(
            *cmd,
            "api",
            "node",
            "--input-type=module",
            "-e",
            "import {securityConfig,loadConfig} from './dist/api/src/config.js';"
            "import {notificationAdapter} from './dist/api/src/memory/reminders.js';"
            "try { loadConfig(process.env);securityConfig(process.env);notificationAdapter(process.env) } catch { process.exit(1) }",
        )
        self.dc(
            *cmd,
            "worker",
            "python",
            "-c",
            "import os,av; from worker import validate_config;from speech import Recognizer;"
            "Recognizer.load(validate_config(os.environ));av.Codec('pcm_mulaw','r')",
        )
        self.dc(
            *cmd,
            "ai",
            "python",
            "-c",
            "import os;from ai.provider import Config;"
            "Config.parse(os.environ) if os.environ['EXTERNAL_AI_ENABLED']=='true' else None",
        )

    def up(self, *names):
        if names:
            self.dc(
                "up",
                "-d",
                "--wait",
                "--wait-timeout",
                "240",
                "--no-deps",
                "--pull",
                "never",
                "--no-build",
                *names,
            )

    def activate(self, previous, candidate):
        running = set(
            self.dc(
                "ps", "--status", "running", "--services", capture=True
            ).splitlines()
        )
        changed = [
            n for n in APPS if n not in running or previous.get(n) != candidate[n]
        ]
        self.up(*(n for n in changed if n != "proxy"))
        self.up(*(n for n in changed if n == "proxy"))
        self.dc(
            "exec",
            "-T",
            "api",
            "node",
            "-e",
            "fetch('http://127.0.0.1:3000/health/ready',{signal:AbortSignal.timeout(5000)}).then(r=>process.exit(r.ok?0:1))",
        )
        for n in APPS[:3]:
            ident = self.dc("ps", "-q", n, capture=True)
            require(
                run(
                    [
                        "docker",
                        "inspect",
                        "--format",
                        "{{.State.Health.Status}}",
                        ident,
                    ],
                    capture=True,
                )
                == "healthy",
                "Unhealthy application service",
            )

    def db(self, *args):
        return self.base + ["exec", "-T", "db", *args]

    def backup(self, folder, recipient):
        require(
            re.fullmatch(r"[A-Fa-f0-9]{40}(?:[A-Fa-f0-9]{24})?", recipient),
            "Supply a verified GPG fingerprint",
        )
        folder.mkdir(mode=0o700, exist_ok=True)
        size = int(
            self.dc(
                "exec",
                "-T",
                "db",
                "psql",
                "-XAt",
                "-U",
                "postgres",
                "-d",
                "pendant",
                "-c",
                "SELECT pg_database_size(current_database())",
                capture=True,
            )
        )
        require(
            shutil.disk_usage(folder).free > size * 2 + 1024**3,
            "Backup space insufficient",
        )
        name = datetime.now(timezone.utc).strftime("pendant-%Y%m%dT%H%M%S.%fZ.dump.gpg")
        partial = folder / (name + ".partial")
        with (
            partial.open("xb") as dest,
            subprocess.Popen(
                self.db("pg_dump", "-U", "postgres", "-d", "pendant", "-Fc"),
                cwd=self.source,
                env=self.env,
                stdout=subprocess.PIPE,
            ) as dump,
        ):
            subprocess.run(
                GPG
                + ["--trust-model", "always", "--recipient", recipient, "--encrypt"],
                stdin=dump.stdout,
                stdout=dest,
                check=True,
            )
            require(dump.wait() == 0 and dest.tell() > 0, "Backup failed")
            dest.flush()
            os.fsync(dest.fileno())
        partial.rename(folder / name)
        sync_dir(folder)
        print("Encrypted database backup", folder / name)

    def restore(self, file):
        require(
            file.is_file() and not file.is_symlink() and file.suffix == ".gpg",
            "Expected trusted encrypted dump",
        )
        args = GPG + ["--decrypt", str(file)]
        subprocess.run(args, stdout=subprocess.DEVNULL, check=True)
        db = datetime.now(timezone.utc).strftime("pendant_restore_%Y%m%d%H%M%S%f")
        self.dc("exec", "-T", "db", "createdb", "-U", "postgres", db)
        with subprocess.Popen(args, stdout=subprocess.PIPE) as plain:
            self.dc(
                "exec",
                "-T",
                "db",
                "pg_restore",
                "-U",
                "postgres",
                "-d",
                db,
                "--exit-on-error",
                "--single-transaction",
                stdin=plain.stdout,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            require(plain.wait() == 0, "Decrypt failed")
        print("Restored to isolated database", db)
        return db


def sync_dir(folder):
    fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def save(home, state):
    target = home / "state.tmp"
    with target.open("w") as f:
        json.dump(state, f)
        f.flush()
        os.fsync(f.fileno())
    target.replace(home / "state.json")
    sync_dir(home)


def verify_https(domain, extra=()):
    for _ in range(36):
        p = subprocess.run(
            [
                "curl",
                "-q",
                "--noproxy",
                "*",
                "-fsS",
                "--proto",
                "=https",
                "--max-time",
                "5",
                *extra,
                f"https://{domain}/health/live",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )
        if p.returncode == 0 and p.stdout.strip() == b'{"status":"ok"}':
            return
        time.sleep(3)
    raise RuntimeError("HTTPS probe failed")


def prepare(home, rev):
    require(SHA.fullmatch(rev), "Supply a reviewed full lowercase Git commit ID")
    run(["git", "fetch", "--no-tags", "origin", rev], cwd=ROOT)
    require(
        run(
            ["git", "rev-parse", "--verify", "FETCH_HEAD^{commit}"],
            cwd=ROOT,
            capture=True,
        )
        == rev,
        "Unexpected Git revision",
    )
    path = Path(tempfile.mkdtemp(dir=home, prefix=rev + "-"))
    with subprocess.Popen(
        ["git", "archive", rev], cwd=ROOT, stdout=subprocess.PIPE
    ) as git:
        with tarfile.open(fileobj=git.stdout, mode="r|") as tar:
            tar.extractall(path, filter="data")
        require(git.wait() == 0, "Source archive failed")
    run(["python3", "scripts/security.py", "source"], cwd=path)
    # Files copied as root in Docker builds must be readable by the runtime UID.
    for f in path.rglob("*"):
        require(not f.is_symlink(), "Unexpected archive symlink")
        f.chmod(0o755 if f.is_dir() or f.stat().st_mode & 0o111 else 0o644)
    run(["python3", "-m", "venv", ".venv"], cwd=path)
    run(
        [
            ".venv/bin/python",
            "-m",
            "pip",
            "install",
            "--only-binary=:all:",
            "-r",
            "worker/requirements-dev.txt",
        ],
        cwd=path,
    )
    run(["make", "setup", "check", "integration", "eval-ai", "scan-deps"], cwd=path)
    return path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "mode",
        choices=[
            "preflight",
            "deploy",
            "rollback",
            "resume",
            "backup",
            "restore",
            "observe",
        ],
    )
    mode = parser.parse_args().mode
    home = Path(os.environ.get("PENDANT_HOME", "/srv/pendant"))
    name = os.environ.get("CONFIG_NAME", "production.env")
    require(
        re.fullmatch(r"production(?:-[a-z0-9_-]+)?\.env", name), "Invalid config name"
    )
    cfg = home / name
    recipient = os.environ.get("BACKUP_RECIPIENT", "")
    revision = os.environ.get("REVISION", "")
    confirm = os.environ.get("CONFIRM_RELEASE", "")
    restore = Path(os.getenv("FILE", ""))
    os.umask(0o077)
    clean = safe_env()
    os.environ.clear()
    os.environ.update(clean)
    with locked(home):
        values = read_config(cfg) if mode in ("deploy", "preflight") else {}
        models = home / "models"
        state = (
            json.loads((home / "state.json").read_text())
            if (home / "state.json").exists()
            else {}
        )
        current = state.get("current")

        def stack(entry):
            saved = home / entry.get("config", "production.env")
            require(
                saved.parent == home, "Configuration must be in the release directory"
            )
            read_config(saved)
            return Stack(home / entry["path"], saved, models, entry["path"])

        if mode == "preflight":
            resources(home)
            Stack(ROOT, cfg, models, "preflight").validate()
            run(
                [
                    sys.executable,
                    "-c",
                    "import sys;from pathlib import Path;sys.path.insert(0,'worker');from weights import cache;cache(sys.argv[1],Path(sys.argv[2]))",
                    values.get("WHISPER_MODEL", "tiny"),
                    str(models),
                ],
                cwd=ROOT,
            )
            print("Host, model and Compose preflight passed")
            return
        if mode in {"backup", "restore", "observe"}:
            active = stack(current or state["pending"])
            if mode == "backup":
                active.backup(home / "backups", recipient)
            elif mode == "restore":
                active.restore(restore)
            else:
                run(
                    ["sh", "scripts/observe.sh", *active.base],
                    cwd=active.source,
                    env=active.env,
                )
            return
        require(confirm == mode, "Explicit CONFIRM_RELEASE required")
        if mode == "deploy":
            resources(home)
            require(
                "pending" not in state,
                "Resolve pending release with resume or rollback first",
            )
            require(
                re.fullmatch(r"[A-Fa-f0-9]{40}(?:[A-Fa-f0-9]{24})?", recipient),
                "Missing backup fingerprint",
            )
            path = prepare(home, revision)
            release = Stack(path, cfg, models, path.name)
            services = release.validate()
            require(
                services["db"]["image"].startswith("pendant-db:")
                and "FROM postgres:17." in (path / "api/Dockerfile").read_text(),
                "Review database major change separately",
            )
            release.build()
            manifest = release.manifest()
            target = {"path": path.name, "manifest": manifest, "config": cfg.name}
            if current:
                require(
                    manifest["db"] == current["manifest"]["db"],
                    "Database image or credentials changed. Use a separate database maintenance window",
                )
                require(
                    stack(current).manifest() == current["manifest"],
                    "Known-good images or configuration changed",
                )
            else:
                if state.get("bootstrap"):
                    require(
                        state["bootstrap"] == manifest["db"],
                        "Bootstrap database changed",
                    )
                else:
                    require(
                        not release.dc("ps", "-aq", capture=True),
                        "Refusing to adopt an existing stack",
                    )
                    state["bootstrap"] = manifest["db"]
                    save(home, state)
            if current:
                release.dc(
                    "up",
                    "-d",
                    "--no-recreate",
                    "--wait",
                    "--wait-timeout",
                    "120",
                    "--pull",
                    "never",
                    "db",
                )
            else:
                release.up("db")
            release.backup(home / "backups", recipient)
            release.dc("run", "--rm", "--no-deps", "--pull", "never", "migrate")
            state["pending"] = target
            save(home, state)
            release.activate(current["manifest"] if current else {}, manifest)
        else:
            if mode == "resume":
                target = state.get("pending")
            else:
                target = current if state.get("pending") else state.get("previous")
            require(target, "No prior verified release. Keep data and investigate")
            release = stack(target)
            values = read_config(home / target.get("config", "production.env"))
            require(release.manifest() == target["manifest"], "Rollback inputs changed")
            release.activate({}, target["manifest"])
        verify_https(values["PUBLIC_DOMAIN"])
        if current and target != current:
            state["previous"] = current
        state["current"] = target
        state.pop("pending", None)
        state.pop("bootstrap", None)
        save(home, state)
        print("Verified release", target["path"])


if __name__ == "__main__":
    try:
        main()
    except (
        OSError,
        RuntimeError,
        KeyError,
        ValueError,
        subprocess.CalledProcessError,
    ) as exc:
        print(
            "Release stopped.",
            str(exc) if isinstance(exc, RuntimeError) else type(exc).__name__,
            file=sys.stderr,
        )
        sys.exit(1)
