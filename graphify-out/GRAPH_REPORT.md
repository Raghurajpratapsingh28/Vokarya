# Graph Report - .  (2026-12-25)

## Corpus Check
- Corpus is ~25,354 words - fits in a single context window. You may not need a graph.

## Summary
- 389 nodes · 931 edges · 11 communities detected
- Extraction: 92% EXTRACTED · 8% INFERRED · 0% AMBIGUOUS · INFERRED: 75 edges (avg confidence: 0.87)
- Token cost unavailable. The local pipeline recorded zero counters because agent token usage was not supplied.

## Community Hubs (Navigation)
- [[_COMMUNITY_Ingestion and storage tests|Ingestion and storage tests]]
- [[_COMMUNITY_Mobile upload protocol|Mobile upload protocol]]
- [[_COMMUNITY_PostgreSQL leases and retries|PostgreSQL leases and retries]]
- [[_COMMUNITY_Migration and storage recovery|Migration and storage recovery]]
- [[_COMMUNITY_Transcription and AI processing|Transcription and AI processing]]
- [[_COMMUNITY_Authentication and privacy|Authentication and privacy]]
- [[_COMMUNITY_API startup and verification|API startup and verification]]
- [[_COMMUNITY_Owner and device operations|Owner and device operations]]
- [[_COMMUNITY_Database configuration and integration|Database configuration and integration]]
- [[_COMMUNITY_Security and deployment decisions|Security and deployment decisions]]
- [[_COMMUNITY_Schema helpers and Graphify|Schema helpers and Graphify]]

## God Nodes (most connected - your core abstractions)
1. `Resumable owner-scoped recording ingestion` - 29 edges
2. `Verified device pairing` - 24 edges
3. `asOwner()` - 22 edges
4. `Strict TypeBox API contracts` - 21 edges
5. `Prisma Client with PostgreSQL driver adapter` - 20 edges
6. `Shared job types, statuses, transitions and policy` - 17 edges
7. `AI Pendant backend setup and references` - 16 edges
8. `Better Auth email verification and sign-in` - 16 edges
9. `exerciseRecordings()` - 15 edges
10. `reconcile()` - 15 edges

## Surprising Connections (you probably didn't know these)
- `Revocation reserves hardware and release increments the binding epoch` --semantically_similar_to--> `Job lease ownership and expiry`  [INFERRED] [semantically similar]
  docs/API.md → api/src/recordings/service.ts
- `Migration 001 tenant deduplication and lease indexes` --conceptually_related_to--> `Session-bound transactions serialized by user`  [INFERRED]
  docs/adr/004-queue.md → api/src/db/owner.ts
- `Owner-scoped recording timeline and independent job status` --cites--> `Shared job types, statuses, transitions and policy`  [EXTRACTED]
  docs/API.md → contracts/schema.ts
- `Resumable owner-scoped recording ingestion` --references--> `OTP limits and bounded process-local throttling`  [EXTRACTED]
  api/src/recordings/service.ts → docs/SECURITY.md
- `Prisma Client with PostgreSQL driver adapter` --references--> `Shared three-connection runtime pool and UTC database sessions`  [EXTRACTED]
  api/src/db/client.ts → docs/adr/007-prisma.md

## Hyperedges (group relationships)
- **Durable publication, transactional enqueue and crash recovery** — service_finalize, service_publish, volume_finalize, service_reconcile, recordings_recovery_test [INFERRED 0.90]
- **Owner, device, consent, quota and disk checks for new uploads** — service_start, owner_asowner, service_permit, service_reserve, volume_admit [EXTRACTED 1.00]
- **Verification, bearer session and transactional owner check** — identity_send, identity_verify, identity_authenticate, routes_protected, owner_asowner [INFERRED 0.90]
- **Verified upload and durable job acknowledgment** — architecture_reservation, api_chunks, api_finalize, architecture_atomic_enqueue, api_stored_ack [EXTRACTED 1.00]
- **Database lease ownership across claim, renewal, completion and recovery** — database_claim_job, database_heartbeat_job, database_finish_job, database_recover_jobs, jobs_result_writer [EXTRACTED 1.00]
- **Disposable PostgreSQL verification across migrations, ingestion and worker faults** — testing_disposable, testing_upgrade, testing_recording, testing_recovery, queue_postgres_run [EXTRACTED 1.00]
- **Recoverable recording upload across disk and SQL** — storage_reservation, storage_serialization, storage_wav, storage_finalization, storage_reconcile [EXTRACTED 1.00]
- **At-least-once processing by a restricted worker** — queue_transaction, queue_001, job_leases, queue_idempotency, queue_registered_claim, queue_worker_role [EXTRACTED 1.00]
- **Session-bound hardware possession proof** — device_registry, device_signature, device_challenge, device_pairing [EXTRACTED 1.00]

## Communities

### Community 0 - "Ingestion and storage tests"
Cohesion: 0.08
Nodes (56): maintenance(), metrics(), Serialized background sweep and aggregate reporting, Recording consent, metadata, quota and disk admission test, Retry cap, lease cancellation and account purge test, Symlink, missing partial and expiry test, exerciseRecordings(), fixture() (+48 more)

### Community 1 - "Mobile upload protocol"
Cohesion: 0.06
Nodes (62): Repository change and verification rules, Derive local calendar day from capture time and IANA zone, Bounded chunk retries with sync before offset commit, Strict TypeBox API contracts, Hide recording, cancel processing and schedule cleanup, Stable HTTP errors and retry responses, Verify file, rename, sync and finalize, Owner-scoped recording timeline and independent job status (+54 more)

### Community 2 - "PostgreSQL leases and retries"
Cohesion: 0.1
Nodes (36): Deletion or consent withdrawal invalidates work, claim_job with SKIP LOCKED and a 60-second lease, finish_job verifies the current lease and deadline, heartbeat_job renews every 20 seconds, Migration 005 reservations, queue functions and cancellation, Job states, transitions and idempotency, recover_jobs scans up to 50 expired leases, Four attempts with 5, 10 and 20 second backoff (+28 more)

### Community 3 - "Migration and storage recovery"
Cohesion: 0.08
Nodes (44): ADR 003 · Private recording volume, ADR 007 · Prisma ORM with SQL migrations, One owner retry cycle for failed transcription, Database dumps exclude recordings and cluster roles, Planned encrypted database and recording snapshots, Isolated database backup and restore drill, Legacy jobs may lack an authoritative owner or target, Reconcile legacy jobs and validate three foreign keys before consumption (+36 more)

### Community 4 - "Transcription and AI processing"
Cohesion: 0.06
Nodes (35): ADR 004 · PostgreSQL work queue, ADR 005 · Local CPU transcription, ADR 006 · Consent-gated text processing, Limit retries and tokens, meter actual costs and pause before monthly budget exhaustion, External processing disabled until operator and user opt in, Separate extraction process without a recording mount, Keep local transcription available when external processing is disabled or fails, Send only necessary text with temporary source labels and local evidence and date mapping (+27 more)

### Community 5 - "Authentication and privacy"
Cohesion: 0.09
Nodes (33): Revocation reserves hardware and release increments the binding epoch, Recording acknowledgment and external AI opt-in settings, Fresh authentication for export and deletion requests, Signed sessions, refresh and revocation, Eight-digit challenge, five-minute expiry, three failures and atomic consumption, Better Auth 1.7.32 with Prisma PostgreSQL adapter, Keyed HMAC digest and hashed verification identifiers, Email verification depends on control of the inbox (+25 more)

### Community 6 - "API startup and verification"
Cohesion: 0.12
Nodes (26): createApp(), OpenAPI 3.1 bearer scheme, Anonymous request limits before authentication, database(), readiness(), loadConfig(), Three-connection pool and bounded timeouts, securityConfig() (+18 more)

### Community 7 - "Owner and device operations"
Cohesion: 0.17
Nodes (22): Public API error mapping, failure(), required(), Verified active bearer session, Sign-in and session validation, asOwner(), pagination(), requireFresh() (+14 more)

### Community 8 - "Database configuration and integration"
Cohesion: 0.16
Nodes (16): Redacted request logging, connection(), Disposable PostgreSQL integration cluster, Sensitive test output guard, Prisma introspection or schema drift check, Use only a new private socket and a disposable data directory., run(), sql() (+8 more)

### Community 9 - "Security and deployment decisions"
Cohesion: 0.14
Nodes (14): ADR 001 · Single-host backend, ADR 002 · Verified email and signed sessions, ADR 008 · Provisioned device proof, Require a fresh sign-in for export and deletion, Dedicated Fastify routes without generic provider endpoints, telemetry or automatic IP collection, Security guidance, Consent, secure BLE bonding, firmware key protection and provisioning remain operational work, Physical state reports confer no remote capture authority (+6 more)

### Community 10 - "Schema helpers and Graphify"
Cohesion: 0.25
Nodes (7): Reviewed source and documentation allowlist, Prepare a reviewed Graphify input tree without traversing the repository., File, path and content checks before staging, stage(), list(), nullable(), object()

## Knowledge Gaps
- **69 isolated node(s):** `Prepare a reviewed Graphify input tree without traversing the repository.`, `Use only a new private socket and a disposable data directory.`, `Single-consumer loop. All queue transitions use the database clock.`, `Invalid input which will not improve with retries.`, `File, path and content checks before staging` (+64 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Resumable owner-scoped recording ingestion` connect `Mobile upload protocol` to `Ingestion and storage tests`, `PostgreSQL leases and retries`, `Migration and storage recovery`, `Authentication and privacy`, `Owner and device operations`?**
  _High betweenness centrality (0.207) - this node is a cross-community bridge._
- **Why does `Shared job types, statuses, transitions and policy` connect `PostgreSQL leases and retries` to `Ingestion and storage tests`, `Database configuration and integration`, `Transcription and AI processing`, `Mobile upload protocol`?**
  _High betweenness centrality (0.186) - this node is a cross-community bridge._
- **Why does `Strict TypeBox API contracts` connect `Mobile upload protocol` to `Ingestion and storage tests`, `Migration and storage recovery`, `Authentication and privacy`, `API startup and verification`, `Owner and device operations`, `Security and deployment decisions`, `Schema helpers and Graphify`?**
  _High betweenness centrality (0.116) - this node is a cross-community bridge._
- **Are the 3 inferred relationships involving `Verified device pairing` (e.g. with `pair()` and `permit()`) actually correct?**
  _`Verified device pairing` has 3 INFERRED edges - model-reasoned connections that need verification._
- **Are the 2 inferred relationships involving `asOwner()` (e.g. with `reconcile()` and `Verified active bearer session`) actually correct?**
  _`asOwner()` has 2 INFERRED edges - model-reasoned connections that need verification._
- **What connects `Prepare a reviewed Graphify input tree without traversing the repository.`, `Use only a new private socket and a disposable data directory.`, `Single-consumer loop. All queue transitions use the database clock.` to the rest of the system?**
  _69 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Ingestion and storage tests` be split into smaller, more focused modules?**
  _Cohesion score 0.08 - nodes in this community are weakly interconnected._