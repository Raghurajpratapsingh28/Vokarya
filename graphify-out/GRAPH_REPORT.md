# Graph Report - .  (2026-12-25)

## Corpus Check
- Corpus is ~16,485 words - fits in a single context window. You may not need a graph.

## Summary
- 257 nodes · 669 edges · 10 communities detected
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 35 edges (avg confidence: 0.87)
- Token cost unavailable. The local pipeline recorded zero counters because agent token usage was not supplied.

## Community Hubs (Navigation)
- [[_COMMUNITY_Backend architecture and roadmap|Backend architecture and roadmap]]
- [[_COMMUNITY_PostgreSQL setup and grants|PostgreSQL setup and grants]]
- [[_COMMUNITY_API startup and integration tests|API startup and integration tests]]
- [[_COMMUNITY_Identity and access controls|Identity and access controls]]
- [[_COMMUNITY_Account and device routes|Account and device routes]]
- [[_COMMUNITY_Deployment and recovery|Deployment and recovery]]
- [[_COMMUNITY_Environment and migration scripts|Environment and migration scripts]]
- [[_COMMUNITY_Durable job queue|Durable job queue]]
- [[_COMMUNITY_Device pairing and transfer|Device pairing and transfer]]
- [[_COMMUNITY_Worker lifecycle|Worker lifecycle]]

## God Nodes (most connected - your core abstractions)
1. `Disposable PostgreSQL integration harness` - 28 edges
2. `Shared PostgreSQL DATABASE_URL validation` - 26 edges
3. `Strict TypeBox API request and response schemas` - 23 edges
4. `registerRoutes()` - 22 edges
5. `Single-use Ed25519 proof and device binding` - 22 edges
6. `Shared Prisma Client with PrismaPg and UTC sessions` - 22 edges
7. `Better Auth email OTP sign-in` - 21 edges
8. `failure()` - 19 edges
9. `Transactional owner lock and current session check` - 17 edges
10. `AI Pendant backend` - 16 edges

## Surprising Connections (you probably didn't know these)
- `Planned attempt and lease fencing for job completion` --semantically_similar_to--> `Recheck the binding epoch after concurrent hardware transfers`  [INFERRED] [semantically similar]
  docs/DATABASE.md → api/src/devices/repository.ts
- `Sensitive output checks before printing test results` --semantically_similar_to--> `Request log redaction and safe error responses`  [INFERRED] [semantically similar]
  scripts/integration.py → api/src/app.ts
- `Single-use Ed25519 proof and device binding` --references--> `Owner-reported pendant status`  [EXTRACTED]
  api/src/devices/repository.ts → docs/API.md
- `Graceful listener and database shutdown` --semantically_similar_to--> `Idle worker lifecycle and signal handling`  [INFERRED] [semantically similar]
  api/src/server.ts → worker/worker.py
- `AI Pendant backend` --references--> `Shared Prisma Client with PrismaPg and UTC sessions`  [EXTRACTED]
  README.md → api/src/db/client.ts

## Hyperedges (group relationships)
- **Prisma CLI, runtime and SQL migrations share one validated PostgreSQL target** — prisma_config_ts, config_loadconfig, migrate_migrate, url_databaseurl, database_url [EXTRACTED 1.00]
- **Session verification and transactional owner checks for account and device operations** — routes_guard, identity_authenticate, owner_asowner, repository_accountstore, repository_devicestore [EXTRACTED 1.00]
- **Fresh challenge after hardware release and transfer** — device_challenge, device_pairing, device_epoch, device_remove, security_test_transfer [EXTRACTED 1.00]
- **Application, Prisma CLI and migrator share one database configuration** — database_url, architecture_listener, architecture_cli, architecture_migrator [EXTRACTED 1.00]
- **Session-bound device proof and safe transfer** — device_pairing, device_registry, auth_sessions, device_challenge, device_epoch, device_transfer [EXTRACTED 1.00]
- **Planned durable ingestion, local transcription and consented extraction** — architecture_ingestion, storage_volume, queue_postgres, transcription_cpu, ai_consent, ai_extraction [EXTRACTED 1.00]

## Communities

### Community 0 - "Backend architecture and roadmap"
Cohesion: 0.08
Nodes (41): Backend repository instructions, Planned usage metering and bounded retries, Planned operator and user opt-in with text minimization, Planned schema and exact evidence checks with human review, ADR 006 planned OpenAI Responses extraction, Untrusted spoken content and model output, TypeBox and health schemas generate OpenAPI and client declarations, Reported status cannot demonstrate physical consent (+33 more)

### Community 1 - "PostgreSQL setup and grants"
Cohesion: 0.11
Nodes (39): Prisma CLI datasource, Advisory lock and migration checksum ledger, PostgreSQL and Prisma data layer, Migration role, schema ownership and grant requirements, Constrained API role with six connections, Ordered transactional SQL runner with psql, Introspected 23-model Prisma schema, UTC instants, local calendar dates and IANA zones (+31 more)

### Community 2 - "API startup and integration tests"
Cohesion: 0.11
Nodes (24): Connection defaults, encoded parameters and invalid URL rejection, Liveness isolation and readiness recovery, database(), readiness(), loadConfig(), Three-connection runtime pool with query and statement timeouts, securityConfig(), Authenticated SMTP delivery over TLS (+16 more)

### Community 3 - "Identity and access controls"
Cohesion: 0.11
Nodes (33): Strict TypeBox API request and response schemas, Export and deletion request tracking, Owner-reported pendant status, Verified sign-in, refresh and session revocation, Consent and retention preferences, Strict JSON validation and stable error codes, Public sign-in and authenticated routes, Atomic single use, keyed digest and retry limits (+25 more)

### Community 4 - "Account and device routes"
Cohesion: 0.17
Nodes (29): Deletion request, consent withdrawal and access revocation, Deduplicated export requests and status tracking, Owner session listing and revocation, Owner consent, retention and time zone updates, createApp(), Origin checks and request throttling before authentication, OpenAPI signed session metadata, Request log redaction and safe error responses (+21 more)

### Community 5 - "Deployment and recovery"
Cohesion: 0.2
Nodes (20): Process liveness, Database readiness probe, SQL migration launcher, Idle Python worker, Mail bridge alone does not restrict outbound destinations, Private database network and API mail bridge, Production configuration preflight only, Caddy public HTTPS edge (+12 more)

### Community 6 - "Environment and migration scripts"
Cohesion: 0.16
Nodes (14): Reviewed local Graphify sources and sensitive content checks, Prepare a reviewed Graphify input tree without traversing the repository., stage(), Clean introspection and Prisma schema drift checks, Delegate the bundled database target to the Compose migrator, URL-derived libpq environment for the SQL runner, migrate(), Runtime and migration role separation (+6 more)

### Community 7 - "Durable job queue"
Cohesion: 0.19
Nodes (13): Local transcription must survive disabled or failed extraction, Migration 003 recording metadata, evidence and task schema, Planned attempt and lease fencing for job completion, Composite owner foreign keys and scoped uniqueness, Migration 001 job scheduling and leases, Validate legacy job owners and targets before consumers, Preserve historical jobs without inventing owners, Job state constraints and planned transitions (+5 more)

### Community 8 - "Device pairing and transfer"
Cohesion: 0.28
Nodes (13): Implemented device pairing sequence, Migration 004 binding epoch and session creation guard, Session-bound challenge with expiry and binding epoch, Recheck the binding epoch after concurrent hardware transfers, Future firmware approval gesture and secure BLE, Keep earlier history with the original owner, Single-use Ed25519 proof and device binding, Hardware UUID alone cannot prove possession (+5 more)

### Community 9 - "Worker lifecycle"
Cohesion: 0.24
Nodes (7): Graceful listener and database shutdown, WorkerTest, Single CPU worker limit, Idle worker lifecycle and signal handling, main(), Lifecycle only. No job claims, model downloads or network calls., validate_config()

## Knowledge Gaps
- **34 isolated node(s):** `Prepare a reviewed Graphify input tree without traversing the repository.`, `Use only a new private socket and a disposable data directory.`, `Lifecycle only. No job claims, model downloads or network calls.`, `Offline Prisma Client generation without a datasource`, `Keep injected database targets separate from local migration credentials` (+29 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Disposable PostgreSQL integration harness` connect `PostgreSQL setup and grants` to `Backend architecture and roadmap`, `API startup and integration tests`, `Identity and access controls`, `Deployment and recovery`, `Environment and migration scripts`, `Durable job queue`, `Device pairing and transfer`?**
  _High betweenness centrality (0.180) - this node is a cross-community bridge._
- **Why does `Shared Prisma Client with PrismaPg and UTC sessions` connect `PostgreSQL setup and grants` to `Backend architecture and roadmap`, `API startup and integration tests`, `Identity and access controls`, `Account and device routes`, `Deployment and recovery`, `Worker lifecycle`?**
  _High betweenness centrality (0.161) - this node is a cross-community bridge._
- **Why does `Shared PostgreSQL DATABASE_URL validation` connect `PostgreSQL setup and grants` to `Backend architecture and roadmap`, `API startup and integration tests`, `Deployment and recovery`, `Environment and migration scripts`?**
  _High betweenness centrality (0.135) - this node is a cross-community bridge._
- **What connects `Prepare a reviewed Graphify input tree without traversing the repository.`, `Use only a new private socket and a disposable data directory.`, `Lifecycle only. No job claims, model downloads or network calls.` to the rest of the system?**
  _34 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Backend architecture and roadmap` be split into smaller, more focused modules?**
  _Cohesion score 0.08 - nodes in this community are weakly interconnected._
- **Should `PostgreSQL setup and grants` be split into smaller, more focused modules?**
  _Cohesion score 0.11 - nodes in this community are weakly interconnected._
- **Should `API startup and integration tests` be split into smaller, more focused modules?**
  _Cohesion score 0.11 - nodes in this community are weakly interconnected._