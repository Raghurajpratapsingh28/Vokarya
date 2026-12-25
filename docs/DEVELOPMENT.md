# Development

Use Node 22.24.0 (`nvm install` then `nvm use`), npm 10.9.9, Python 3.13.18, Make, OpenSSL, Docker and Compose v2. Use an isolated environment for Python tools.

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r worker/requirements-dev.txt
make setup
make check
make integration
make weights MODEL=tiny
make start
make smoke
```

`make setup` generates an ignored local env file if absent, adds missing `AUTH_SECRET`, `WORKER_DB_PASSWORD` and `AI_DB_PASSWORD` and derives a missing `DATABASE_URL` from a legacy local `API_DB_PASSWORD`, runs locked npm installation with lifecycle scripts disabled and generates Prisma Client. Install the native PostgreSQL tools listed in [testing](TESTING.md) for integration and model introspection. The harness creates its own database. No running PostgreSQL service is needed. The pinned Python requirements include Psycopg binary, PyAV with bundled FFmpeg, Faster Whisper, CTranslate2, NumPy and ONNX Runtime. Use binary wheels and an isolated environment. See [ADR 005](adr/005-transcription.md). Make prefers the local virtual environment when present. The API and speech Dockerfiles have development and production targets. The text worker uses one image for both environments. The API dev target watches TypeScript. Restart the worker after changing its mounted files. Rebuild on contract or dependency changes.

| Command | Scope |
|---|---|
| `make format` | Apply Biome and Ruff formatting |
| `make format-check lint typecheck test build` | Run host checks without Docker |
| `make compose-check` | Render dev and production with ephemeral substitutions |
| `make check` | All checks above, without applying formatting |
| `make start` / `make status` / `make stop` | Local Compose lifecycle, no volume deletion |
| `make models` | Introspect the disposable migrated database into Prisma and generate the client |
| `make contracts` | Regenerate OpenAPI and TypeScript declarations |
| `make integration` | Test clean and legacy migrations, Prisma drift, auth, isolation, recordings and worker concurrency |
| `make smoke-recording` | Exercise authenticated uploads and durable enqueue with temporary local storage and PostgreSQL |
| `make weights MODEL=tiny` or `MODEL=base` | Download and verify public weights with host curl. Reuse verified files offline |
| `make smoke-transcription SAMPLE=/private/clip.wav` | Authenticated local upload through independent real worker and timestamped storage |
| `make benchmark SAMPLE=/private/clips` | Run both real models separately on up to ten approved clips in disposable queues |
| `make eval-ai` | Offline replay of 60 synthetic labels. No provider access |
| `make eval-ai-live` | Paid synthetic evaluation guarded by explicit flags, credentials and cap. Follow the [AI runbook](runbooks/ai.md) |
| `make seed` | Insert two synthetic local accounts into the development Compose database without sessions |
| `make migrate` | Apply ordered migrations, also run on startup |
| `make smoke` | Loopback HTTP assertions |
| `make backup` / `make restore FILE=...` | Local database drill in a new database |
| `make preflight` | Validate host prerequisites and protected production configuration. |
| `make deploy`, `make rollback`, `make resume` | Explicit server-side actions. Follow [the release checklist](RELEASE.md). |

## Database connection

Edit `DATABASE_URL` in the root `.env` after `make setup`. The API, Prisma CLI and migration command use this literal PostgreSQL URL. An exported value takes precedence. Restart after changes. Percent-encode special characters in usernames and passwords. Use an existing database, the public schema and a direct endpoint. Keep provider-required TLS options. Example with placeholders

```dotenv
DATABASE_URL=postgresql://USER:ENCODED_PASSWORD@HOST:5432/DATABASE?schema=public&sslmode=verify-full
```

- **Docker Compose** creates a private database named `pendant`. Keep the generated URL with user `pendant_api` and host `db`. Only containers resolve this hostname. The one-shot migrator uses `POSTGRES_PASSWORD` to connect as `postgres` to that same database. The API receives the limited URL. Use `make start` for startup and `make migrate` to reapply pending SQL. Compose binds the API to host loopback on `API_PORT` (default 3000). Seed, backup and restore commands target this bundled database.
- **Native or hosted PostgreSQL** uses a host accessible from your machine. Install `psql`. Check the target before running `make migrate` (also `npm run migrate`). If the URL login can manage roles, schema and grants, the URL alone is sufficient for migrations. For a restricted runtime login, set `MIGRATION_USER` and `MIGRATION_PASSWORD` for the same target, or inject them into the migration process. Supply both in the environment if overriding the URL there. See [migration safety](DATABASE.md#migration-safety) for required privileges. Run `make build` then `npm start`. The API uses `AUTH_SECRET` from setup and listens on `127.0.0.1:3000` by default (`HOST`, `PORT`). Use a limited runtime login in production.

Native storage defaults to the ignored `recordings/` under the project root. Set `RECORDINGS_DIR` for a dedicated private volume. A native worker accepts standard libpq PG settings for a dedicated queue login. Supply PGHOST and stage the selected model to enable queue consumption when running `.venv/bin/python worker/worker.py`. See the [worker runbook](runbooks/worker.md). With no PGHOST it waits for shutdown. The test mail adapter is injected only by the integration harness. Sign-in through the HTTP server needs a configured SMTP relay. Without it the API returns 503 for OTP requests. To work locally without a relay, use the synthetic test flows in `api/integration/security.test.ts`. Never expose the mailbox over HTTP.

## Text process

Run `node scripts/setup.mjs` after an upgrade for local role credentials. `worker/requirements-dev.txt` pulls in both worker dependency sets. The API contract is generated by `make contracts`. [The extraction schema](AI.md#prompt-and-validation) is generated separately and tested for drift. Real AI processing defaults off. Keep evaluation fixtures, their references and test providers out of the graph and container.

## Graphify navigation and regeneration

Use `graphify query "readiness"` or `graphify explain "registerHealth"` from the root. Verify inferred edges in source. The graph is a navigation aid. Its source paths are relative to this repository.

Use the installed Graphify Codex skill with `graphifyy==0.4.13`. To install on a clean machine use `pipx install graphifyy==0.4.13` and `graphify install --platform codex`. Review `scripts/graph_stage.py` and every listed input for sensitive data. Extend the explicit list for new safe files. The original owner-bearing PRD stays outside the corpus. The reviewed PRD reference is included. No secrets, env files, recordings, transcripts, database contents, dependencies, build outputs or caches belong there.

1. Run `python3 scripts/graph_stage.py` from the root. This creates a fresh private staging directory and prints its path. It copies only reviewed regular files, preserving relative paths.
2. In that directory run the installed `/graphify .` skill with local AST extraction and Codex semantic extraction on the safe staged files only. Keep its working files there. Do not use an external indexing API, URL ingestion, remote export or whole-repository watch hook. CLI `graphify update` alone only updates code.
3. When merging Graphify 0.4.13 results, distinguish the two worker.py entrypoints. Prefix the AI file’s worker_main and worker_rationale_1 IDs and matching edge references with ai_ before deduplication. Inspect the staged report, JSON paths and HTML. Copy only `GRAPH_REPORT.md`, `graph.json` and `graph.html` from the staging output into the root `graphify-out/`. Validate with `graphify query "readiness"`. Keep caches and temporary paths out of the checkout. If the skill is unavailable, document the blocker and retain the [Mermaid diagrams](ARCHITECTURE.md).

The installed HTML exporter references a remote script. For offline use, install `vis-network@9.1.9` with `npm install --prefix "$TEMP_DIR" --ignore-scripts --save-exact vis-network@9.1.9` in a fresh temporary directory. Replace only the viewer's unpkg script tag with an inline script containing the package's MIT license in a comment and `standalone/umd/vis-network.min.js` without its source map directive. Check for remote script tags before opening. Preserve the generated graph data.

## Companion changes

The new services live in `api/src/memory/`. Run `make integration` for the complete disposable flow, including the TypeBox to OpenAPI response checks. Keep the private relay disabled. The protected inbox requires no push setup. For the optional encrypted database path use `make backup-encrypted` and `make restore-encrypted` according to the [drill](runbooks/backup-restore.md#encrypted-database-drill). GnuPG and Bash are host tools for that path only. See [ADR 009](adr/009-companion.md).

## Release verification

Use Python 3.13 and a separate virtual environment for `scripts/requirements-audit.txt`. Add only the two command links to PATH as shown in [host setup](RELEASE.md). Install the locked JS and Python development dependencies as above. CI checks PRs to main, pushes to main and manual dispatch. The default job uses Linux x64. Select the Linux ARM64 runner for qualification when available. Actions have read-only repository access. The job neither publishes images nor deploys.

| Command | Scope |
|---|---|
| `make logs` | Bounded local API and worker logs |
| `make scan` | npm and Python package advisories, OpenAPI and offline candidate secret checks |
| `python3 scripts/security.py images pendant-{api,migrate,worker,ai,proxy,db}:candidate` | Bash after CI-style native production builds. Downloads public advisories separately. Scans local exported images sequentially with networking off |
| `make release-test` | Driver unit and failure paths, included in check |
| `make drill` | [Private Docker rehearsal](TESTING.md#release-drills) with synthetic data, real encrypted restore and simulated rollback |
| `make soak MODEL=tiny SAMPLE=/private/clips` | Local authorized metadata reads during a real speech batch |
| `make observe` | Managed host aggregate metrics |
| `make prod-backup` and `make prod-restore` | Managed encrypted database drill, with separate recipient or file input. Follow [recovery instructions](runbooks/backup-restore.md) |

Review new dependencies and all service digests in [ADR 010](adr/010-release.md). Rerun the scans after updating images. Package checks need public advisory access. Do not post private source code to an indexing service.
