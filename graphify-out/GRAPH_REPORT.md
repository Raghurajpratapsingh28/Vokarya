# Graph Report - .  (2026-12-25)

## Corpus Check
- Corpus is ~32,579 words - fits in a single context window. You may not need a graph.

## Summary
- 381 nodes · 1000 edges · 10 communities detected
- Extraction: 79% EXTRACTED · 21% INFERRED · 0% AMBIGUOUS · INFERRED: 207 edges (avg confidence: 0.82)
- Token cost unavailable. The local pipeline recorded zero counters because agent token usage was not supplied.

## Community Hubs (Navigation)
- [[_COMMUNITY_Owner authorization, pairing and recording operations|Owner authorization, pairing and recording operations]]
- [[_COMMUNITY_Audio validation, speech inference and transcript quality|Audio validation, speech inference and transcript quality]]
- [[_COMMUNITY_PostgreSQL migrations, readiness and recovery|PostgreSQL migrations, readiness and recovery]]
- [[_COMMUNITY_Architecture, privacy and release decisions|Architecture, privacy and release decisions]]
- [[_COMMUNITY_Fastify startup, authentication and HTTP contracts|Fastify startup, authentication and HTTP contracts]]
- [[_COMMUNITY_Job leases and atomic transcript publication|Job leases and atomic transcript publication]]
- [[_COMMUNITY_Durable ingestion, evidence and extraction scheduling|Durable ingestion, evidence and extraction scheduling]]
- [[_COMMUNITY_Private volume, upload tests and metrics|Private volume, upload tests and metrics]]
- [[_COMMUNITY_Offline model configuration and worker lifecycle|Offline model configuration and worker lifecycle]]
- [[_COMMUNITY_Disposable integration tests and speech benchmarks|Disposable integration tests and speech benchmarks]]

## God Nodes (most connected - your core abstractions)
1. `Queue` - 23 edges
2. `registerRoutes()` - 22 edges
3. `asOwner()` - 22 edges
4. `run()` - 20 edges
5. `recordingRoutes()` - 18 edges
6. `exerciseRecordings()` - 17 edges
7. `reconcile()` - 16 edges
8. `Resumable recording uploads and delayed sync` - 16 edges
9. `PostgreSQL data model and access roles` - 16 edges
10. `SpeechTests` - 15 edges

## Surprising Connections (you probably didn't know these)
- `SpeechTests` --implements--> `Mocked speech with real storage, version and lease contention`  [INFERRED]
  worker/tests/test_speech.py → docs/TESTING.md
- `Shared PostgreSQL pool through PrismaPg` --conceptually_related_to--> `PostgreSQL data model and access roles`  [INFERRED]
  api/src/db/client.ts → docs/DATABASE.md
- `database()` --implements--> `Prisma Client with a shared pool of three and UTC sessions`  [INFERRED]
  api/src/db/client.ts → docs/adr/007-prisma.md
- `API liveness, private readiness and worker health` --references--> `registerHealth()`  [INFERRED]
  docs/runbooks/health.md → api/src/health/routes.ts
- `registerHealth()` --implements--> `Readiness checks migrated columns and recording storage`  [INFERRED]
  api/src/health/routes.ts → docs/API.md

## Hyperedges (group relationships)
- **Readiness requires a compatible database and accessible recording filesystem** — routes_readiness, server_probe, client_readiness, volume_capacity [EXTRACTED 1.00]
- **Recording actions require a valid session, paired device and owner acknowledgement** — owner_asowner, service_permit, service_start, service_write, service_finalize, service_retry [EXTRACTED 1.00]
- **A verified file and a versioned queue entry establish a stored clip, including after rollback** — volume_finalize, service_publish, service_key, service_reconcile, jobs_queue [INFERRED 0.90]
- **Leased result publication and conditional completion share one transaction** — jobs_queue_finish, jobs_commit, speech_publish, speech_publish_speech, jobs_finish_job [INFERRED 0.90]
- **Segment storage, conversation membership, extraction scheduling and evidence versions** — speech_postgres_segments, speech_postgres_group, speech_postgres_extract, speech_postgres_versions, speech_postgres_rollback [EXTRACTED 1.00]
- **Single CPU recognizer and one consumer for transcription only** — worker_main, speech_load, jobs_queue_run, speech_speech_handler [EXTRACTED 1.00]
- **Durable ingestion from verified upload through local recognition** — docs_recordings, docs_volume, docs_queue, docs_transcription, docs_evidence [EXTRACTED 1.00]
- **Single transaction for valid speech results and eligible work** — docs_leases, docs_speech_write, docs_evidence, docs_grouping, docs_extraction [EXTRACTED 1.00]

## Communities

### Community 0 - "Owner authorization, pairing and recording operations"
Cohesion: 0.09
Nodes (56): Signed bearer session and active user verification, Authenticated user and session identity, asOwner(), pagination(), requireFresh(), Serialize owner actions with revocation and recheck the session, Concurrent upload, replay and finalization checks, Retry, lease cancellation and deletion checks (+48 more)

### Community 1 - "Audio validation, speech inference and transcript quality"
Cohesion: 0.08
Nodes (36): Decode mu-law in bounded one-second packets, Protocol v1. Never hand paths, containers or unverified bytes to a decoder., read_clip(), Source, Canonical mono 16 kHz PCM or mu-law WAV, Bounded PCM normalization and local μ-law decoding with PyAV, Preserve the source sample clock to retain original offsets, Whole-clip silence handling and optional Silero voice detection (+28 more)

### Community 2 - "PostgreSQL migrations, readiness and recovery"
Cohesion: 0.08
Nodes (43): readiness(), Isolated database backup and restore drill, Database outage, liveness and readiness recovery checks, Shared DATABASE_URL for API, Prisma CLI and migrator, Preserve legacy jobs and verify their owners before consumption, Ordered SQL migrations with advisory locking and drift checks, Keep one migration history and preserve SQL-only constraints, PostgreSQL data model and access roles (+35 more)

### Community 3 - "Architecture, privacy and release decisions"
Cohesion: 0.09
Nodes (42): Word error rate includes script mismatches and insertions, HTTP API v1, Backend architecture and runtime dependencies, Better Auth verified email and signed database sessions, Real speech smoke and Tiny versus Base benchmark, Planned usage caps, retry limits and monthly spend enforcement, OpenAPI and client declarations from TypeBox and Fastify, Oracle ARM64 deployment template and resource ceilings (+34 more)

### Community 4 - "Fastify startup, authentication and HTTP contracts"
Cohesion: 0.1
Nodes (29): Limit requests before resolving a session, createApp(), OpenAPI 3.1 route and bearer definitions, Public errors and retry hints, Redacted route logging and server-generated request identifiers, database(), Shared PostgreSQL pool through PrismaPg, loadConfig() (+21 more)

### Community 5 - "Job leases and atomic transcript publication"
Cohesion: 0.1
Nodes (24): Lease-bound source read and atomic publication under owner lock, Four automatic attempts and one owner retry cycle, Deferred transactional result writer, fail_speech(), Rollback result writes if the lease or completion check fails, Shared job types and queue timing policy, Retry without logging inference results or exception content, Queue (+16 more)

### Community 6 - "Durable ingestion, evidence and extraction scheduling"
Cohesion: 0.09
Nodes (34): Phone retains its copy until verified storage acknowledgement, Database dumps exclude recordings and cluster roles, PostgreSQL as the only job broker, One worker can enqueue transactionally without another service, Bounded offset writes with duplicate verification, At-least-once processing requires idempotent effects, Versioned transcript evidence and timestamped segments, Opted-in, ready evidence queues a revision for future extraction (+26 more)

### Community 7 - "Private volume, upload tests and metrics"
Cohesion: 0.16
Nodes (24): Authenticated upload smoke and queue recovery tests, maintenance(), metrics(), exerciseRecordings(), fixture(), sum(), Owner recording quota, open uploads and disk admission, Preserve free space when admitting a clip or chunk (+16 more)

### Community 8 - "Offline model configuration and worker lifecycle"
Cohesion: 0.11
Nodes (17): Verify owner path, single-link file, size, digest and header, Conserve CPU and memory with one loaded Tiny model and one thread, Persistent private recordings and read-only worker mounts, Verified local Tiny or Base weights with preferred INT8 execution, load(), Offline faster-whisper inference on CPU, parse(), select_compute() (+9 more)

### Community 9 - "Disposable integration tests and speech benchmarks"
Cohesion: 0.14
Nodes (16): Disposable PostgreSQL cluster using a private socket, Use only a new private socket and a disposable data directory., run(), Bound local WAV inputs for opt-in speech tests, Prisma introspection or schema comparison, sql(), Legacy upgrade, row preservation and migration drift test, Optional authorized local speech input through the upload API (+8 more)

## Knowledge Gaps
- **47 isolated node(s):** `Prepare a reviewed Graphify input tree without traversing the repository.`, `Use only a new private socket and a disposable data directory.`, `DatabaseConfigError`, `Single-consumer loop. All queue transitions use the database clock.`, `Invalid input which will not improve with retries.` (+42 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Queue` connect `Job leases and atomic transcript publication` to `Owner authorization, pairing and recording operations`, `Audio validation, speech inference and transcript quality`, `PostgreSQL migrations, readiness and recovery`, `Durable ingestion, evidence and extraction scheduling`, `Private volume, upload tests and metrics`, `Disposable integration tests and speech benchmarks`?**
  _High betweenness centrality (0.127) - this node is a cross-community bridge._
- **Why does `Backend architecture and runtime dependencies` connect `Architecture, privacy and release decisions` to `Offline model configuration and worker lifecycle`, `Audio validation, speech inference and transcript quality`, `Fastify startup, authentication and HTTP contracts`, `Durable ingestion, evidence and extraction scheduling`?**
  _High betweenness centrality (0.084) - this node is a cross-community bridge._
- **Why does `run()` connect `Job leases and atomic transcript publication` to `Audio validation, speech inference and transcript quality`, `PostgreSQL migrations, readiness and recovery`, `Architecture, privacy and release decisions`, `Durable ingestion, evidence and extraction scheduling`, `Disposable integration tests and speech benchmarks`?**
  _High betweenness centrality (0.074) - this node is a cross-community bridge._
- **Are the 14 inferred relationships involving `Queue` (e.g. with `Single-model, single-claim speech worker. No external provider credentials.` and `Real v1 volume, restricted worker connection and SQL. Only inference is mocked.`) actually correct?**
  _`Queue` has 14 INFERRED edges - model-reasoned connections that need verification._
- **Are the 2 inferred relationships involving `asOwner()` (e.g. with `Scope data to the authenticated owner and recheck live sessions` and `reconcile()`) actually correct?**
  _`asOwner()` has 2 INFERRED edges - model-reasoned connections that need verification._
- **Are the 3 inferred relationships involving `recordingRoutes()` (e.g. with `Session check on protected routes with explicit refresh` and `exerciseRecordings()`) actually correct?**
  _`recordingRoutes()` has 3 INFERRED edges - model-reasoned connections that need verification._
- **What connects `Prepare a reviewed Graphify input tree without traversing the repository.`, `Use only a new private socket and a disposable data directory.`, `DatabaseConfigError` to the rest of the system?**
  _47 weakly-connected nodes found - possible documentation gaps or missing edges._