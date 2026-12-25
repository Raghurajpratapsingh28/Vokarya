# Graph Report - .  (2026-12-25)

## Corpus Check
- 81 files · ~53,517 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 611 nodes · 1560 edges · 12 communities detected
- Extraction: 86% EXTRACTED · 14% INFERRED · 0% AMBIGUOUS · INFERRED: 221 edges (avg confidence: 0.81)
- Token cost unavailable. The local pipeline recorded zero counters because agent token usage was not supplied.

## Community Hubs (Navigation)
- [[_COMMUNITY_Companion routes and scheduling|Companion routes and scheduling]]
- [[_COMMUNITY_Text extraction and budget controls|Text extraction and budget controls]]
- [[_COMMUNITY_Speech inference and queue leases|Speech inference and queue leases]]
- [[_COMMUNITY_Backend setup and schema verification|Backend setup and schema verification]]
- [[_COMMUNITY_Account ownership and transcript access|Account ownership and transcript access]]
- [[_COMMUNITY_Private uploads and operational recovery|Private uploads and operational recovery]]
- [[_COMMUNITY_Journal evidence and companion data|Journal evidence and companion data]]
- [[_COMMUNITY_Fastify startup and authentication|Fastify startup and authentication]]
- [[_COMMUNITY_API integration and response checks|API integration and response checks]]
- [[_COMMUNITY_Retention, notifications and encrypted recovery|Retention, notifications and encrypted recovery]]
- [[_COMMUNITY_Typed HTTP schemas|Typed HTTP schemas]]
- [[_COMMUNITY_Offline speech model cache|Offline speech model cache]]

## God Nodes (most connected - your core abstractions)
1. `Consent-gated text extraction and local journals` - 34 edges
2. `Companion workflows and version conflict handling` - 33 edges
3. `Local CPU transcription with Faster Whisper and CTranslate2` - 30 edges
4. `asOwner()` - 29 edges
5. `Authenticated owner lock and live session recheck` - 27 edges
6. `Resumable recording ingestion` - 26 edges
7. `PostgreSQL data model and Prisma Client` - 25 edges
8. `registerRoutes()` - 20 edges
9. `P0 backend coverage and release gates` - 20 edges
10. `HTTP API v1 and generated OpenAPI 3.1 contracts` - 18 edges

## Surprising Connections (you probably didn't know these)
- `Stop rollout and recheck migration history on failure` --references--> `migrate()`  [INFERRED]
  docs/runbooks/failures.md → scripts/migrate.ts
- `End-to-end companion tests with storage and workers` --conceptually_related_to--> `Companion workflows and version conflict handling`  [INFERRED]
  api/integration/security.test.ts → docs/API.md
- `Removal receipts and offline cleanup status` --conceptually_related_to--> `Companion workflows and version conflict handling`  [INFERRED]
  contracts/schema.ts → docs/API.md
- `rate()` --implements--> `Sign-in delivery quotas and IP throttling`  [INFERRED]
  api/src/routes.ts → docs/SECURITY.md
- `registerRoutes()` --implements--> `HTTP API v1 and generated OpenAPI 3.1 contracts`  [INFERRED]
  api/src/routes.ts → docs/API.md

## Hyperedges (group relationships)
- **Offline model preparation, live connection and single-handler polling** — worker_single_cpu, speech_load, worker_queue_ready, jobs_queue_run, speech_speech_handler [EXTRACTED 1.00]
- **One leased handler with heartbeat and atomic completion** — jobs_queue_claim, jobs_queue_process, jobs_queue_heartbeat, jobs_queue_finish, jobs_queue_recover [EXTRACTED 1.00]
- **Consent and spending checks around text dispatch** — worker_ai_fence, worker_ai_month, provider_provider_extract, worker_ai_usage, worker_ai_parts [EXTRACTED 1.00]
- **Session checks and owner locking across protected requests** — routes_protected_scope, identity_session, owner_asowner, owner_session_lock [INFERRED 0.90]
- **Recover a finalized file when job insertion rolls back** — recordings_rollback_test, volume_finalize, service_publish, service_reconcile, service_enqueue [INFERRED 0.90]
- **Project current evidence and the task agenda onto a journal day** — repository_daily_journal, points_visiblefacts, tasks_agenda, schema_http_journal [EXTRACTED 1.00]
- **Today combines the current local date, visible highlights and confirmed agenda** — timeline_today, common_today, points_points, tasks_agenda [INFERRED 0.90]
- **Suppress invalidated evidence across journal reads, edits and exports until the due rebuild finishes** — journal_rollup, journal_rebuild, timeline_dirty_guard, portability_portability [INFERRED 0.90]
- **Reconcile automatic suggestions with owner review, deletion and reminder eligibility** — journal_candidates, tasks_transitions, tasks_tombstone, reminders_eligibility [INFERRED 0.88]
- **Commit one live speech result and eligible extraction atomically** — database_leases, database_evidence, database_groups, database_queue, docs_transcription [EXTRACTED 1.00]
- **Text dispatch requires live evidence, consent, budget and lease** — ai_optin, ai_minimal, ai_budget, database_leases, ai_provider [EXTRACTED 1.00]
- **Source loss invalidates dependent data and pending reminders before final cleanup** — database_edits, database_schedule, database_dirty, database_receipts [EXTRACTED 1.00]

## Communities

### Community 0 - "Companion routes and scheduling"
Cohesion: 0.04
Nodes (67): bounds(), instant(), isoDay(), localDay(), shift(), today(), A local deadline must resolve to exactly one instant in its IANA zone, Allowlisted Graphify staging and offline graph viewer (+59 more)

### Community 1 - "Text extraction and budget controls"
Cohesion: 0.05
Nodes (68): ADR 004 PostgreSQL work queue, ADR 006 separate consent-gated text process, Exact excerpts support auditable evidence at the cost of paraphrasing, Reused evidence can appear in multiple manifests, Monthly usage reservations, settlement and cost deferral, Revision manifests and reusable evidence checkpoints, Keep provider access separate from speech and audio storage, Bounded text packets and temporary labels (+60 more)

### Community 2 - "Speech inference and queue leases"
Cohesion: 0.05
Nodes (50): Protocol v1. Never hand paths, containers or unverified bytes to a decoder., Source, Job leases, heartbeat and transactional result checks, Expired lease recovery and bounded retries, Exercise queue, speech and text processing against PostgreSQL, Job types and retry policy from the shared queue contract, Commit result and conditional job completion atomically, Job (+42 more)

### Community 3 - "Backend setup and schema verification"
Cohesion: 0.06
Nodes (67): ADR 001 single-host backend stack, ADR 002 verified email and signed sessions, ADR 007 Prisma ORM and SQL migration boundary, ADR 008 provisioned device possession proof, Backend change and verification rules, Public liveness and private readiness, Readiness checks migrated schema and storage capacity, Owner and session bound challenge flow (+59 more)

### Community 4 - "Account ownership and transcript access"
Cohesion: 0.07
Nodes (64): Input limits, pagination and error codes, Owner preferences, consent and timezone, createApp(), Request throttling before session resolution, Redacted logging with route templates and server request IDs, failure(), Public error codes separate HTTP failures from internal details, required() (+56 more)

### Community 5 - "Private uploads and operational recovery"
Cohesion: 0.06
Nodes (59): ADR 003 private recording volume, ADR 005 local CPU transcription, Bounded byte ranges and durable offsets, Digest verification, atomic rename and transactional enqueue, Stable per-binding clip identity and committed offset, Retain phone copy until verified stored acknowledgement, Canonical mono 16 kHz PCM16 and μ-law WAV, Verified upload and fenced CPU processing (+51 more)

### Community 6 - "Journal evidence and companion data"
Cohesion: 0.09
Nodes (57): ADR 009 companion delivery, exports and verification, Reconcile task candidates and protect reviewed edits, Resolve timing in the original capture timezone, Incremental hourly notes and local midnight journal refresh, Immutable transcript corrections, Local date windows and unambiguous wall times, Recording, conversation and account removal, Session-bound expiring Markdown and JSON exports (+49 more)

### Community 7 - "Fastify startup and authentication"
Cohesion: 0.09
Nodes (32): Fastify runtime dependencies and bounded PostgreSQL pool, database(), Shared Prisma PostgreSQL adapter with UTC transactions, loadConfig(), Three database connections and finite query timeouts, Production origin, transport and credential checks, securityConfig(), Better Auth with a transactional Prisma adapter (+24 more)

### Community 8 - "API integration and response checks"
Cohesion: 0.13
Nodes (24): Fastify OpenAPI 3.1 with bearer authentication, Check actual responses locally without new runtime dependencies, checkContracts(), Detect fields lost during response serialization, verifyCoverage(), Successful HTTP responses checked against OpenAPI, Companion integration and encrypted backup commands, exerciseRecordings() (+16 more)

### Community 9 - "Retention, notifications and encrypted recovery"
Cohesion: 0.1
Nodes (25): Notification opt-in and ambiguous local time tests, Complete erasure and removal receipts after all applicable purges, expire(), finishCleanup(), Commit expiry markers before removing local files, Minute-by-minute retention, file reconciliation and cleanup, Fresh authentication and short-lived session-bound export grants, notificationAdapter() (+17 more)

### Community 10 - "Typed HTTP schemas"
Cohesion: 0.33
Nodes (3): Authenticated companion endpoints with typed request and response schemas, list(), object()

### Community 11 - "Offline speech model cache"
Cohesion: 0.38
Nodes (6): Prepare and mount verified offline speech weights, Verify staged replacements before updating offline cache, cache(), Pinned Tiny and Base revisions with per-file digest checks, Explicit cache preparation. Runtime verifies the exact same offline manifest., valid()

## Knowledge Gaps
- **56 isolated node(s):** `Use only a new private socket and a disposable data directory.`, `Single-consumer loop. All queue transitions use the database clock.`, `Invalid input which will not improve with retries.`, `Explicit cache preparation. Runtime verifies the exact same offline manifest.`, `Deterministic local projection from live, validated evidence. No external calls.` (+51 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Consent-gated text extraction and local journals` connect `Text extraction and budget controls` to `Companion routes and scheduling`, `Speech inference and queue leases`, `Backend setup and schema verification`, `Account ownership and transcript access`, `Private uploads and operational recovery`, `Journal evidence and companion data`, `API integration and response checks`?**
  _High betweenness centrality (0.151) - this node is a cross-community bridge._
- **Why does `Local CPU transcription with Faster Whisper and CTranslate2` connect `Private uploads and operational recovery` to `Text extraction and budget controls`, `Speech inference and queue leases`, `Backend setup and schema verification`, `Account ownership and transcript access`, `Journal evidence and companion data`, `API integration and response checks`?**
  _High betweenness centrality (0.123) - this node is a cross-community bridge._
- **Why does `PostgreSQL data model and Prisma Client` connect `Backend setup and schema verification` to `Companion routes and scheduling`, `Text extraction and budget controls`, `Speech inference and queue leases`, `Journal evidence and companion data`, `Fastify startup and authentication`, `Retention, notifications and encrypted recovery`?**
  _High betweenness centrality (0.086) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `Consent-gated text extraction and local journals` (e.g. with `Owner isolation and stale evidence after a correction` and `Recording consent, external AI preference and retention`) actually correct?**
  _`Consent-gated text extraction and local journals` has 6 INFERRED edges - model-reasoned connections that need verification._
- **Are the 12 inferred relationships involving `Companion workflows and version conflict handling` (e.g. with `End-to-end companion tests with storage and workers` and `Daily agenda and visible facts with pending recomputation checks`) actually correct?**
  _`Companion workflows and version conflict handling` has 12 INFERRED edges - model-reasoned connections that need verification._
- **Are the 7 inferred relationships involving `Local CPU transcription with Faster Whisper and CTranslate2` (e.g. with `.transcribe()` and `Current or historical transcript with ordered segments`) actually correct?**
  _`Local CPU transcription with Faster Whisper and CTranslate2` has 7 INFERRED edges - model-reasoned connections that need verification._
- **Are the 3 inferred relationships involving `asOwner()` (e.g. with `Verified active user and signed session resolution` and `Serialize journal updates by owner and recheck due work under a row lock`) actually correct?**
  _`asOwner()` has 3 INFERRED edges - model-reasoned connections that need verification._