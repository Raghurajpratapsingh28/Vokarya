"""Offline source checks, immutable scan tools and public dependency advisories."""

import argparse
import json
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

GITLEAKS = "zricethezav/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f"
TRIVY = "aquasec/trivy@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36"
# Match the private staging directory owner without granting DAC_OVERRIDE.
IDENTITY = ["--user", f"{os.getuid()}:{os.getgid()}", "-e", "HOME=/tmp"]


def run(*args):
    subprocess.run(args, check=True)


def source():
    # Scan just the candidate tree. Never hand the scanner .git or runtime directories.
    if Path(".git").exists():
        names = (
            subprocess.check_output(
                ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"]
            )
            .decode()
            .split("\0")
        )
    else:
        names = [str(p) for p in Path(".").rglob("*") if p.is_file()]
    count = 0
    with tempfile.TemporaryDirectory() as tmp:
        for name in names:
            if not name:
                continue
            p = Path(name)
            if (
                p.is_symlink()
                or not p.is_file()
                or (p.name.startswith(".env") and p.name != ".env.example")
                or (
                    {
                        "backups",
                        "recordings",
                        "models",
                        "node_modules",
                        "secrets",
                        ".venv",
                        ".git",
                    }
                    & set(p.parts)
                    and not str(p).startswith("api/src/recordings/")
                )
                or p.suffix
                in {".dump", ".key", ".pem", ".wav", ".mp3", ".flac", ".sqlite", ".gpg"}
            ):
                raise SystemExit("Unsafe or missing release file")
            dst = Path(tmp) / p
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(p, dst)
            count += 1
        print(f"Scanning {count} candidate files")
        # Keep findings in process memory. Only two exact public literals are approved.
        expected = {
            "/scan/worker/weights.py": hashlib.sha256(
                b"fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab"
            ).hexdigest(),
            "/scan/graphify-out/graph.html": "dbdd64592840059df399efe2a69766ce6b7454d1ff1b9246efe8e1667250af43",
        }
        result = subprocess.run(
            [
                "docker",
                "run",
                "--rm",
                "--network",
                "none",
                "--read-only",
                *IDENTITY,
                "--cap-drop",
                "ALL",
                "-v",
                f"{tmp}:/scan:ro",
                GITLEAKS,
                "dir",
                "--no-banner",
                "--report-format",
                "json",
                "--report-path",
                "-",
                "/scan",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )
        if result.returncode not in (0, 1):
            raise SystemExit("Secret scanner unavailable")
        findings = json.loads(result.stdout)
        if result.returncode and not findings:
            raise SystemExit("Secret scan failed")
        for hit in findings or []:
            value = hashlib.sha256(hit["Secret"].encode()).hexdigest()
            if hit["RuleID"] != "generic-api-key" or value != expected.get(hit["File"]):
                raise SystemExit(
                    f"Unexpected credential pattern in {hit['File']} at line {hit['StartLine']}"
                )
        print("No unexpected credential patterns")


def images(names):
    if not names:
        raise SystemExit("Supply local image references")
    # No Docker socket in the scanner. Process one exported image at a time.
    with tempfile.TemporaryDirectory() as tmp:
        if shutil.disk_usage(tmp).free < 5 * 1024**3:
            raise SystemExit("Insufficient scratch space for image scanning")
        run(
            "docker",
            "run",
            "--rm",
            *IDENTITY,
            "--cap-drop",
            "ALL",
            "-v",
            f"{tmp}:/audit",
            TRIVY,
            "image",
            "--cache-dir",
            "/audit/cache",
            "--disable-telemetry",
            "--skip-version-check",
            "--no-progress",
            "--download-db-only",
            "--timeout",
            "10m",
        )
        failed = False
        for name in names:
            if shutil.disk_usage(tmp).free < 2500 * 1024**2:
                raise SystemExit("Insufficient scratch space for next image")

            print("Checking", name, flush=True)
            dest = Path(tmp) / "candidate.tar"
            run("docker", "image", "save", "-o", str(dest), name)
            result = subprocess.run(
                [
                    "docker",
                    "run",
                    "--rm",
                    *IDENTITY,
                    "--cap-drop",
                    "ALL",
                    "--network",
                    "none",
                    "--memory",
                    "1g",
                    "--cpus",
                    "1",
                    "-v",
                    f"{tmp}:/audit",
                    TRIVY,
                    "image",
                    "--cache-dir",
                    "/audit/cache",
                    "--skip-version-check",
                    "--skip-db-update",
                    "--offline-scan",
                    "--disable-telemetry",
                    "--no-progress",
                    "--scanners",
                    "vuln,secret",
                    "--severity",
                    "HIGH,CRITICAL",
                    "--ignore-unfixed",
                    "--format",
                    "json",
                    "--timeout",
                    "12m",
                    "--parallel",
                    "2",
                    "--input",
                    "/audit/candidate.tar",
                ],
                stdout=subprocess.PIPE,
                check=True,
            )
            report = json.loads(result.stdout)
            if not report.get("Results"):
                raise SystemExit("Empty scan report")
            findings = 0
            for section in report["Results"]:
                for entry in section.get("Vulnerabilities", []):
                    print(
                        entry["PkgName"],
                        entry["VulnerabilityID"],
                        entry["Severity"],
                        entry.get("FixedVersion"),
                    )
                    findings += 1
                findings += len(section.get("Secrets", []))
            print(
                "High/critical fixable vulnerabilities or secret findings:",
                findings,
                flush=True,
            )
            failed |= findings > 0
            dest.unlink()
        if failed:
            raise SystemExit("Image findings require review")


def deps():
    run("npm", "audit", "--audit-level=high")
    run(
        "pip-audit",
        "--no-deps",
        "--disable-pip",
        "--progress-spinner",
        "off",
        "-r",
        "worker/requirements-dev.txt",
    )
    run("openapi-spec-validator", "contracts/openapi.json")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("check", choices=("source", "deps", "images"))
    parser.add_argument("images", nargs="*")
    args = parser.parse_args()
    if args.check == "images":
        images(args.images)
    elif args.check == "source":
        source()
    else:
        deps()
