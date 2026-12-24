# AI Pendant backend · Database, identity and security foundation

## Current handoff · 25 December 2026

Completed the requested PostgreSQL, Prisma ORM, account and device API foundation before the audio proof of concept. The PRD remains unchanged. No automatic deployment, commit or push. The working directory has no Git metadata.

- Added `db/migrations/002_identity.sql`, `003_memory.sql` and `004_binding_epoch.sql`. Preserved 001 and its checksum ledger. Added `prisma/schema.prisma` (23 models), `prisma.config.ts`, runtime client and transaction helpers under `api/src/db`, synthetic `db/seed.sql` and expanded `db/test.sql`.
- `api/src/auth/identity.ts` uses Better Auth with the Prisma adapter, OTP hashing, signed sessions, SMTP and delivery throttling. The test-only mailbox is injected in process. `api/src/account/repository.ts` and `api/src/devices/repository.ts` implement scoped transactions, consent preferences, revocation, export and deletion requests, Ed25519 pairing and transfer. Added `routes.ts`, `errors.ts` and updated Fastify, config, listener and readiness.
- `contracts/schema.ts`, `scripts/contracts.mjs`, `contracts/openapi.json` and `contracts/client.d.ts` cover 22 operations including 18 protected routes. Existing health responses remain compatible.
- Updated npm pins and lockfile, Docker build, Compose and Caddy, env placeholders and setup, Makefile, CI, `scripts/integration.py`, `api/integration/security.test.ts`, unit tests, graph staging, instructions, README, architecture, ERD, deployment, testing and security guides, runbooks, ADRs 001, 002, 007 and 008. Setup appended a new independent AUTH_SECRET to the ignored local mode-0600 env file without replacing database credentials.

## Checks

- `make setup && make check && make integration` passed on macOS ARM64, Node 22.24.0, Python 3.13.9, PostgreSQL 14.17, Prisma 7.10.1. Biome and Ruff formatting and lint, shell syntax, strict TypeScript, 6/6 Node unit tests, 2/2 Python tests, builds, Prisma validation, generated contract drift and both Compose configuration checks passed.
- Prisma introspection, client generation and schema diff passed. The native disposable harness verified clean and repeat migration, constraint and privilege checks, double seed, populated 001 upgrade retaining the historical job and rejection of a modified SQL copy. No local customer database was used.
- 10/10 API integration tests passed, including OTP expiry and replay, session extension and revocation, all protected route guards, two-user isolation, device proof, transfer, settings, account requests, throttle and CORS checks and real loopback HTTP smoke. A time-zone mismatch uncovered in the first run was corrected by setting all Prisma connections to UTC.
- Both npm audits returned zero known vulnerabilities after patched transitive pins. A separate clean npm install, generate, production prune and compiled application boot passed. Test keys and mail were local. No SMTP, external auth service, hardware or AI provider was live-tested.
- Final rerun of `make models`, `make contracts`, `make check` and `make integration` exited zero. Prisma compared the 23-model schema with the clean database and reported no difference. The integration suite also checks that a suspended account cannot create sessions and that the database rejects two active pendants per user.
- Two additional compiled-server trials used a temporary PostgreSQL cluster with SCRAM authentication over loopback. Both had live/ready 200, unauthenticated current user 401, delivery without SMTP 503, live 200 and ready 503 during a database outage, ready 200 on recovery and clean SIGTERM exit.
- Verified security metadata for all 22 OpenAPI operations, all seven Mermaid diagrams, local documentation links, private network membership and port publication. Only Caddy publishes production ports. Configuration checks used synthetic substitutions.
- Graphify 0.4.13 rebuilt [the report](../graphify-out/GRAPH_REPORT.md), [JSON](../graphify-out/graph.json) and [offline HTML](../graphify-out/graph.html) from 20 supported source files and 25 reviewed documents. Verified 251 nodes, 577 edges and 11 communities, paths and endpoints, credential exclusions, offline script syntax and local queries for Prisma and readiness. SQL, Prisma schema and MJS are represented through documentation and TypeScript because the installed detector skipped those file types. Browser interaction was not tested. Semantic extraction token usage was unavailable.

## Limitations and next phase

Docker Desktop startup timed out after 50 seconds. No socket was available. Container builds, Compose startup, PostgreSQL 17, Caddy/TLS, Oracle performance and hosted CI remain unverified. Retest on a working engine. Provisioning hardware keys and configuring a real relay require operator action. The schema is ready for content. No producer or worker handles audio, archives, final purges or retention. Export/deletion endpoints track requests. Reconcile and validate legacy job FKs before enabling consumers.

Next implement the PRD audio proof of concept using consented private samples, CPU Faster Whisper and timestamped segment persistence. Gate Luna on consent, verified access and cost controls. Before accepting real user data implement purge and export processing and encrypted recovery.


## Prior initialization (historical results)

The starting directory contained only the supplied PRD and no Git metadata. Preserved the original. Completed the backend foundation preceding PRD phase 1.

- `api/src/{app,config,server}.ts`, `api/src/health/routes.ts`, `contracts/health.json` and `api/test/backend.test.ts` implement and test health and configuration. `api/src/auth/test-mail.ts` supplies an in-memory test adapter.
- `db/migrate.sh`, `db/migrations/001_jobs.sql` and `db/test.sql` provide the migration ledger, job schema, limited login and rollback-only constraints test. `worker/worker.py` and `worker/tests/test_worker.py` implement and test idle lifecycle.
- `.nvmrc`, `package*.json`, `tsconfig*.json`, `biome.json`, `worker/requirements*.txt`, `.editorconfig`, ignore files, `.env.example`, `Makefile` and `scripts/` cover tooling and local operations.
- `api/Dockerfile`, `worker/Dockerfile`, `compose*.yaml`, `infra/Caddyfile` and `.github/workflows/ci.yml` define the container and CI templates.
- `README.md`, `AGENTS.md`, the PRD reference, architecture, API, database, development, deployment, security and testing guides, six ADRs and six runbooks describe this phase.

