"""Prepare a reviewed Graphify input tree without traversing the repository."""

import re
import tempfile
from pathlib import Path

FILES = """
AGENTS.md
README.md
api/integration/soak.ts
db/migrations/009_review_guards.sql
scripts/release.py
scripts/security.py
scripts/drill.py
scripts/metrics.py
scripts/test_release.py
scripts/observe.sh
docs/ENVIRONMENT.md
docs/RELEASE.md
docs/adr/010-release.md
api/src/app.ts
api/src/config.ts
api/src/server.ts
api/src/auth/test-mail.ts
api/src/auth/identity.ts
api/src/db/client.ts
api/src/db/url.ts
scripts/migrate.ts
api/src/db/owner.ts
api/src/routes.ts
api/src/notes/repository.ts
api/src/notes/routes.ts
api/src/memory/common.ts
api/src/memory/lifecycle.ts
api/src/memory/points.ts
api/src/memory/tasks.ts
api/src/memory/reminders.ts
api/src/memory/portability.ts
api/src/memory/routes.ts
api/src/memory/timeline.ts
api/integration/contracts.ts
db/migrations/008_companion.sql
scripts/secure-backup.sh
docs/P0.md
docs/adr/009-companion.md
docs/runbooks/companion.md
api/src/errors.ts
api/src/account/repository.ts
api/src/devices/repository.ts
api/src/recordings/service.ts
api/src/recordings/volume.ts
api/src/recordings/maintenance.ts
api/src/recordings/routes.ts
api/integration/recordings.ts
contracts/jobs.json
db/migrations/005_ingestion.sql
db/migrations/006_transcription.sql
db/migrations/007_notes.sql
contracts/extraction.json
worker/ai/schema.py
worker/ai/provider.py
worker/ai/worker.py
worker/ai/journal.py
worker/jobs.py
worker/audio.py
worker/speech.py
worker/weights.py
worker/tests/test_speech.py
worker/tests/speech_postgres.py
worker/tests/speech_smoke.py
worker/tests/queue_postgres.py
api/integration/security.test.ts
contracts/schema.ts
prisma.config.ts
prisma/schema.prisma
db/migrations/002_identity.sql
db/migrations/003_memory.sql
db/migrations/004_binding_epoch.sql
scripts/contracts.mjs
scripts/integration.py
api/src/health/routes.ts
api/test/backend.test.ts
worker/worker.py
worker/tests/test_worker.py
contracts/health.json
db/migrations/001_jobs.sql
db/test.sql
db/migrate.sh
scripts/compose-check.sh
scripts/deploy.sh
scripts/dev.sh
scripts/setup.mjs
scripts/smoke.mjs
scripts/graph_stage.py
docs/AI.md
docs/PRD.md
docs/ARCHITECTURE.md
docs/API.md
docs/DATABASE.md
docs/DEVELOPMENT.md
docs/DEPLOYMENT.md
docs/PROGRESS.md
docs/SECURITY.md
docs/TESTING.md
docs/adr/001-stack.md
docs/adr/002-auth.md
docs/adr/003-storage.md
docs/adr/004-queue.md
docs/adr/005-transcription.md
docs/adr/006-ai.md
docs/adr/007-prisma.md
docs/adr/008-device-proof.md
docs/runbooks/startup.md
docs/runbooks/worker.md
docs/runbooks/ai.md
docs/runbooks/health.md
docs/runbooks/backup-restore.md
docs/runbooks/failures.md
docs/runbooks/rollback.md
docs/runbooks/troubleshooting.md
""".split()


def stage() -> Path:
    root = Path(__file__).resolve().parents[1]
    dest = Path(tempfile.mkdtemp(prefix="pendant-graph-"))
    for name in FILES:
        source = root / name
        if (
            not source.is_file()
            or source.resolve() != source
            or not source.is_relative_to(root)
            or source.suffix
            not in {".md", ".ts", ".py", ".sh", ".json", ".mjs", ".sql", ".prisma"}
        ):
            raise ValueError(f"Unsafe Graphify input: {name}")
        text = source.read_text(encoding="utf-8")
        if re.search(
            r"-----BEGIN [A-Z ]*PRIVATE KEY|sk-[A-Za-z0-9_-]{20,}|"
            r"(?i:password|api_key|secret)=[A-Za-z0-9_-]{16,}",
            text,
        ):
            raise ValueError(f"Review sensitive content in {name}")
        target = dest / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
    return dest


if __name__ == "__main__":
    print(stage())
