# Graph Report - .  (2026-12-25)

## Corpus Check
- Corpus is ~41,445 words - fits in a single context window. You may not need a graph.

## Summary
- 471 nodes · 1156 edges · 13 communities detected
- Extraction: 82% EXTRACTED · 18% INFERRED · 0% AMBIGUOUS · INFERRED: 204 edges (avg confidence: 0.81)
- Token cost unavailable. The local pipeline recorded zero counters because agent token usage was not supplied.

## Community Hubs (Navigation)
- [[_COMMUNITY_API architecture, PostgreSQL migrations and operations|API architecture, PostgreSQL migrations and operations]]
- [[_COMMUNITY_Owner transactions and recording reliability|Owner transactions and recording reliability]]
- [[_COMMUNITY_Fastify startup, security and storage|Fastify startup, security and storage]]
- [[_COMMUNITY_OpenAI dispatch, usage and budget controls|OpenAI dispatch, usage and budget controls]]
- [[_COMMUNITY_Consent, evidence and daily journals|Consent, evidence and daily journals]]
- [[_COMMUNITY_CPU speech inference and quality checks|CPU speech inference and quality checks]]
- [[_COMMUNITY_Job leases, retries and integration checks|Job leases, retries and integration checks]]
- [[_COMMUNITY_Transcript and notes API contracts|Transcript and notes API contracts]]
- [[_COMMUNITY_Speech worker startup, benchmarking and Graphify|Speech worker startup, benchmarking and Graphify]]
- [[_COMMUNITY_Session security and email verification|Session security and email verification]]
- [[_COMMUNITY_Upload protocol and bounded audio decoding|Upload protocol and bounded audio decoding]]
- [[_COMMUNITY_Strict extraction schema and date resolution|Strict extraction schema and date resolution]]
- [[_COMMUNITY_Disposable PostgreSQL harness|Disposable PostgreSQL harness]]

## God Nodes (most connected - your core abstractions)
1. `Consent-gated text extraction and local journals` - 32 edges
2. `asOwner()` - 26 edges
3. `Fastify assembly, listener and worker dependencies` - 25 edges
4. `Authenticated owner locks and live session checks` - 25 edges
5. `PostgreSQL storage and Prisma models` - 24 edges
6. `ADR 005 Local CPU transcription with Faster Whisper` - 20 edges
7. `registerRoutes()` - 17 edges
8. `SpeechTests` - 15 edges
9. `AI Pendant backend` - 15 edges
10. `ADR 003 Private recording volume and recoverable writes` - 15 edges

## Surprising Connections (you probably didn't know these)
- `Announce one handler and model revision after connection` --conceptually_related_to--> `Speech worker readiness and incident diagnostics`  [INFERRED]
  worker/worker.py → docs/runbooks/worker.md
- `Delivery limits, proxy trust and redacted logs` --conceptually_related_to--> `rate()`  [INFERRED]
  docs/SECURITY.md → api/src/routes.ts
- `HTTP limits, error codes and pagination` --conceptually_related_to--> `failure()`  [INFERRED]
  docs/API.md → api/src/errors.ts
- `Resumable recording protocol and stored confirmation` --conceptually_related_to--> `recordingRoutes()`  [INFERRED]
  docs/API.md → api/src/recordings/routes.ts
- `Verify file size, digest and WAV header before decoding` --semantically_similar_to--> `validWave()`  [INFERRED] [semantically similar]
  worker/audio.py → api/src/recordings/volume.ts

## Hyperedges (group relationships)
- **Correction invalidates stale evidence and triggers journal recomputation** — repository_correct, repository_notes, repository_tasks, repository_journal, security_test_editchecks [INFERRED 0.90]
- **Recover a file finalized before job insertion committed** — service_publish, volume_finalize, service_reconcile, recordings_recoverycheck [INFERRED 0.90]
- **Bind authenticated requests to owner transactions across repositories** — identity_authenticate, routes_sessiongate, owner_asowner, repository_accountstore, repository_devicestore, repository_notesstore, service_recordingservice [INFERRED 0.90]
- **Consent and spending checks around text dispatch** — worker_ai_fence, worker_ai_month, provider_provider_extract, worker_ai_usage, worker_ai_parts [EXTRACTED 1.00]
- **One leased handler with heartbeat and atomic completion** — jobs_queue_claim, jobs_queue_process, jobs_queue_heartbeat, jobs_queue_finish, jobs_queue_recover [EXTRACTED 1.00]
- **Offline model preparation, live connection and single-handler polling** — worker_single_cpu, speech_load, worker_queue_ready, jobs_queue_run, speech_speech_handler [EXTRACTED 1.00]
- **Dispatch requires enablement, live evidence, consent, lease and funds** — architecture_text, ai_enablement, ai_consent, database_lease, database_groups, ai_reservation [EXTRACTED 1.00]
- **Recoverable upload and durable transcription handoff** — architecture_ingestion, api_reservation, api_chunks, api_finalize, database_jobs, failures_resume [EXTRACTED 1.00]
- **Immutable correction and local journal rebuild** — database_correction, database_groups, database_manifest, database_dirty_days, ai_journals [EXTRACTED 1.00]

## Communities

### Community 0 - "API architecture, PostgreSQL migrations and operations"
Cohesion: 0.06
Nodes (67): HTTP limits, error codes and pagination, Device challenge, transfer and binding revocation, Fresh sign-in for export and deletion requests, Liveness and readiness probes for database and filesystem, Verified sign-in, refresh and revocation, HTTP API v1 OpenAPI and TypeScript generation, Session challenge and hardware approval flow, Service boundaries and private storage (+59 more)

### Community 1 - "Owner transactions and recording reliability"
Cohesion: 0.07
Nodes (60): Lock the active owner and recheck session expiry within the transaction, asOwner(), pagination(), requireFresh(), Serialize account actions with revocation, Check ownership, recording consent, metadata and storage limits, exerciseRecordings(), fixture() (+52 more)

### Community 2 - "Fastify startup, security and storage"
Cohesion: 0.07
Nodes (40): Explicit CORS origin allowlist without cookies, createApp(), Map failures to public codes and generic recording errors, Redacted route-template logs and server-generated request IDs, Rate limit before resolving sessions, Fastify assembly, listener and worker dependencies, Validate pool bounds and reject invalid configuration without disclosure, Verify liveness independence and readiness recovery (+32 more)

### Community 3 - "OpenAI dispatch, usage and budget controls"
Cohesion: 0.07
Nodes (41): Manifest reuse and duplicate charge risk require per-call accounting, Per-owner UTC monthly cost and usage ledger, Configurable Luna prices and currency assumptions, Reserve before dispatch and hold uncertain costs, main(), Text-only, single-claim consumer. Provider calls never hold a database lock., Exception, Serialize journal rebuilds by owner (+33 more)

### Community 4 - "Consent, evidence and daily journals"
Cohesion: 0.09
Nodes (44): Backend implementation and handoff requirements, Exact excerpts preserve auditability at the cost of paraphrasing, Task reconciliation with protected edits and cancellation history, Lease-bound incremental checkpoints by transcript and ordinal, Per-dispatch consent and revision checks without action tools, Capture-local date resolution with explicit uncertainty, ADR 006 Independent text worker with external processing disabled by default, Versioned strict schema and exact excerpt validation (+36 more)

### Community 5 - "CPU speech inference and quality checks"
Cohesion: 0.1
Nodes (25): Protocol v1. Never hand paths, containers or unverified bytes to a decoder., Source, Job, PermanentFailure, Single-consumer loop. All queue transitions use the database clock., Invalid input which will not improve with retries., Uncertain recognition warrants local review, Offline CPU recognition with supported precision (+17 more)

### Community 6 - "Job leases, retries and integration checks"
Cohesion: 0.11
Nodes (25): Versioned transcript evidence with original timestamps, Shared queue state machine and idempotency contract, Lease claim, heartbeat and transactional result publication, Expired lease recovery, bounded retries and cancellation, Disposable PostgreSQL cluster with a private socket, Prisma introspection or schema difference check, Isolated API and worker integration suites, Job types and retry policy from the shared queue contract (+17 more)

### Community 7 - "Transcript and notes API contracts"
Cohesion: 0.17
Nodes (21): Version-checked correction through correct_segment, Withhold journals due for recomputation and preserve user edits, Paginate current_parts for the active conversation revision, notesStore(), Filter stale suggestions and restrict evidence by owner, Current transcript and ordered segments for a live recording and conversation, UTC monthly AI charges, reservations and budget pause state, Conversation notes, daily journal, tasks and AI usage endpoints (+13 more)

### Community 8 - "Speech worker startup, benchmarking and Graphify"
Cohesion: 0.1
Nodes (19): Reviewed Graphify staging and offline navigation, Distinct speech and text entrypoints in the Graphify merge, Reviewed graph inputs with path and content checks, Prepare a reviewed Graphify input tree without traversing the repository., stage(), Single CPU worker and restricted database connection, backlog(), benchmark() (+11 more)

### Community 9 - "Session security and email verification"
Cohesion: 0.18
Nodes (19): Authenticate verified session and exclude pending deletions, createIdentity(), Database-backed per-address delivery cooldown and hourly limit, Signed bearer sessions and rotating email verification codes, Sign in by email and revalidate the resulting session, Resolve an authenticated principal before validating private requests, Public email sign-in endpoints with route-specific throttling, get() (+11 more)

### Community 10 - "Upload protocol and bounded audio decoding"
Cohesion: 0.19
Nodes (17): Bounded raw byte transfer and committed offsets, Atomic finalization, integrity checks and retry status, Stable clip identity and validated mono WAV metadata, Resumable recording protocol and stored confirmation, Capture reservation through fenced speech publication, Persistent reservations allow recovery after rename rollback, Bound G.711 decoding to one-second packets, Owner-bound storage key and no-follow file checks (+9 more)

### Community 11 - "Strict extraction schema and date resolution"
Cohesion: 0.18
Nodes (18): BaseModel, Action, Text packet with temporary source labels and capture context, Event, Resolve local dates and preserve ambiguous clock times, normalized(), Notes, packet() (+10 more)

### Community 12 - "Disposable PostgreSQL harness"
Cohesion: 0.5
Nodes (3): Use only a new private socket and a disposable data directory., run(), sql()

## Knowledge Gaps
- **44 isolated node(s):** `Prepare a reviewed Graphify input tree without traversing the repository.`, `Use only a new private socket and a disposable data directory.`, `DatabaseConfigError`, `Single-consumer loop. All queue transitions use the database clock.`, `Invalid input which will not improve with retries.` (+39 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Fastify assembly, listener and worker dependencies` connect `Fastify startup, security and storage` to `API architecture, PostgreSQL migrations and operations`, `Owner transactions and recording reliability`, `OpenAI dispatch, usage and budget controls`, `Consent, evidence and daily journals`, `CPU speech inference and quality checks`, `Transcript and notes API contracts`, `Speech worker startup, benchmarking and Graphify`, `Strict extraction schema and date resolution`?**
  _High betweenness centrality (0.276) - this node is a cross-community bridge._
- **Why does `Consent-gated text extraction and local journals` connect `Consent, evidence and daily journals` to `API architecture, PostgreSQL migrations and operations`, `Owner transactions and recording reliability`, `OpenAI dispatch, usage and budget controls`, `Job leases, retries and integration checks`, `Transcript and notes API contracts`, `Upload protocol and bounded audio decoding`, `Strict extraction schema and date resolution`?**
  _High betweenness centrality (0.116) - this node is a cross-community bridge._
- **Why does `Authenticated owner locks and live session checks` connect `API architecture, PostgreSQL migrations and operations` to `Owner transactions and recording reliability`, `OpenAI dispatch, usage and budget controls`, `Consent, evidence and daily journals`, `Job leases, retries and integration checks`, `Session security and email verification`, `Upload protocol and bounded audio decoding`?**
  _High betweenness centrality (0.107) - this node is a cross-community bridge._
- **Are the 5 inferred relationships involving `Consent-gated text extraction and local journals` (e.g. with `Recording consent, external AI opt-in and retention preferences` and `Paginate current_parts for the active conversation revision`) actually correct?**
  _`Consent-gated text extraction and local journals` has 5 INFERRED edges - model-reasoned connections that need verification._
- **Are the 2 inferred relationships involving `asOwner()` (e.g. with `Authenticate verified session and exclude pending deletions` and `Authenticated owner locks and live session checks`) actually correct?**
  _`asOwner()` has 2 INFERRED edges - model-reasoned connections that need verification._
- **Are the 4 inferred relationships involving `Authenticated owner locks and live session checks` (e.g. with `Lock the active owner and recheck session expiry within the transaction` and `Validate opaque owner and recording identifiers against storage keys`) actually correct?**
  _`Authenticated owner locks and live session checks` has 4 INFERRED edges - model-reasoned connections that need verification._
- **Are the 3 inferred relationships involving `PostgreSQL storage and Prisma models` (e.g. with `Database-backed per-address delivery cooldown and hourly limit` and `UTC PrismaPg adapter with bounded transaction waits`) actually correct?**
  _`PostgreSQL storage and Prisma models` has 3 INFERRED edges - model-reasoned connections that need verification._