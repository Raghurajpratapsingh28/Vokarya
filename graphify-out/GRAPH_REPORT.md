# Graph Report - .  (2026-12-25)

## Corpus Check
- 90 files · ~63,850 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 827 nodes · 2233 edges · 12 communities detected
- Extraction: 87% EXTRACTED · 13% INFERRED · 0% AMBIGUOUS · INFERRED: 287 edges (avg confidence: 0.82)
- Token cost unavailable. The local pipeline recorded zero counters because agent token usage was not supplied.

## Community Hubs (Navigation)
- [[_COMMUNITY_Recording integrity and multilingual speech qualification|Recording integrity and multilingual speech qualification]]
- [[_COMMUNITY_Identity, device trust and data boundaries|Identity, device trust and data boundaries]]
- [[_COMMUNITY_Companion timeline, journals and task lifecycle|Companion timeline, journals and task lifecycle]]
- [[_COMMUNITY_Host releases, backups and rollback|Host releases, backups and rollback]]
- [[_COMMUNITY_Leased jobs and bounded audio decoding|Leased jobs and bounded audio decoding]]
- [[_COMMUNITY_Consent, evidence and AI spending|Consent, evidence and AI spending]]
- [[_COMMUNITY_Owner-scoped repositories and clip storage|Owner-scoped repositories and clip storage]]
- [[_COMMUNITY_Fastify security and session checks|Fastify security and session checks]]
- [[_COMMUNITY_API verification, supply chain and load tests|API verification, supply chain and load tests]]
- [[_COMMUNITY_Release gates and fault recovery drills|Release gates and fault recovery drills]]
- [[_COMMUNITY_Reminder delivery and network policy|Reminder delivery and network policy]]
- [[_COMMUNITY_Typed HTTP schema helpers|Typed HTTP schema helpers]]

## God Nodes (most connected - your core abstractions)
1. `Consent-gated text extraction and local journals` - 34 edges
2. `Companion workflows and version conflict handling` - 34 edges
3. `Local CPU transcription with Faster Whisper and CTranslate2` - 30 edges
4. `asOwner()` - 29 edges
5. `Authenticated owner lock and live session recheck` - 29 edges
6. `Resumable recording ingestion` - 28 edges
7. `PostgreSQL data model and Prisma Client` - 26 edges
8. `main()` - 25 edges
9. `P0 backend coverage and release gates` - 25 edges
10. `Operator-controlled release of the bundled private Compose stack` - 22 edges

## Surprising Connections (you probably didn't know these)
- `Stop rollout and recheck migration history on failure` --references--> `migrate()`  [INFERRED]
  docs/runbooks/failures.md → scripts/migrate.ts
- `Scoped export requests and paginated downloads` --conceptually_related_to--> `Companion workflows and version conflict handling`  [INFERRED]
  contracts/schema.ts → docs/API.md
- `Removal receipts and offline cleanup status` --conceptually_related_to--> `Companion workflows and version conflict handling`  [INFERRED]
  contracts/schema.ts → docs/API.md
- `End-to-end companion tests with storage and workers` --conceptually_related_to--> `Companion workflows and version conflict handling`  [INFERRED]
  api/integration/security.test.ts → docs/API.md
- `Zero-row readiness query checks required columns` --conceptually_related_to--> `PostgreSQL data model and Prisma Client`  [INFERRED]
  api/src/db/client.ts → docs/DATABASE.md

## Hyperedges (group relationships)
- **Session checks and owner locking across protected requests** — routes_protected_scope, identity_session, owner_asowner, owner_session_lock [INFERRED 0.90]
- **Today combines the current local date, visible highlights and confirmed agenda** — timeline_today, common_today, points_points, tasks_agenda [INFERRED 0.90]
- **Project current evidence and the task agenda onto a journal day** — repository_daily_journal, points_visiblefacts, tasks_agenda, schema_http_journal [EXTRACTED 1.00]
- **Offline model preparation, live connection and single-handler polling** — worker_single_cpu, speech_load, worker_queue_ready, jobs_queue_run, speech_speech_handler [EXTRACTED 1.00]
- **Suppress invalidated evidence across journal reads, edits and exports until the due rebuild finishes** — journal_rollup, journal_rebuild, timeline_dirty_guard, portability_portability [INFERRED 0.90]
- **Reconcile automatic suggestions with owner review, deletion and reminder eligibility** — journal_candidates, tasks_transitions, tasks_tombstone, reminders_eligibility [INFERRED 0.88]
- **Text dispatch requires live evidence, consent, budget and lease** — ai_optin, ai_minimal, ai_budget, database_leases, ai_provider [EXTRACTED 1.00]
- **One leased handler with heartbeat and atomic completion** — jobs_queue_claim, jobs_queue_process, jobs_queue_heartbeat, jobs_queue_finish, jobs_queue_recover [EXTRACTED 1.00]
- **Consent and spending checks around text dispatch** — worker_ai_fence, worker_ai_month, provider_provider_extract, worker_ai_usage, worker_ai_parts [EXTRACTED 1.00]
- **Preserve rollback inputs until a backed-up and migrated candidate passes private and public probes** — release_backup_encrypted, release_checkpoints, release_selective, release_verify, release_state, release_rollback [EXTRACTED 1.00]
- **Source loss invalidates dependent data and pending reminders before final cleanup** — database_edits, database_schedule, database_dirty, database_receipts [EXTRACTED 1.00]
- **Promote only after approved inputs, encrypted backup, migration, private readiness and HTTPS all pass** — release_approval, runbook_backup_managed, database_migrations, api_readiness, release_verify, release_promotion [EXTRACTED 1.00]
- **Recover a consistent point, verify all files and reconcile access and deletions before cutover** — runbook_backup_manifest, runbook_backup_quiesce, runbook_backup_restore, runbook_backup_reconcile [EXTRACTED 1.00]

## Communities

### Community 0 - "Recording integrity and multilingual speech qualification"
Cohesion: 0.04
Nodes (93): ADR 003 private recording volume, ADR 005 local CPU transcription, Limited memory favors serial builds and on-demand observation, Update Node, Python, PostgreSQL and pinned image digests together, Bounded byte ranges and durable offsets, Digest verification, atomic rename and transactional enqueue, Stable per-binding clip identity and committed offset, Retain phone copy until verified stored acknowledgement (+85 more)

### Community 1 - "Identity, device trust and data boundaries"
Cohesion: 0.06
Nodes (95): ADR 001 single-host backend stack, ADR 002 verified email and signed sessions, ADR 007 Prisma ORM and SQL migration boundary, ADR 008 provisioned device possession proof, ADR 009 companion delivery, exports and verification, Loss of the only host requires verified off-host recovery, Backend change and verification rules, Reconcile task candidates and protect reviewed edits (+87 more)

### Community 2 - "Companion timeline, journals and task lifecycle"
Cohesion: 0.04
Nodes (78): Notification opt-in and ambiguous local time tests, bounds(), instant(), isoDay(), localDay(), same(), shift(), today() (+70 more)

### Community 3 - "Host releases, backups and rollback"
Cohesion: 0.05
Nodes (85): Keep expanded database state during application rollback, Rebuild the Caddy proxy with reviewed dependencies in a minimal image, ADR 010 native builds and manual single-host release, Sample Docker, PostgreSQL and bounded logs without another long-running service, Read-only pinned Actions and native image verification without deployment authority, Public liveness and private readiness, Readiness checks migrated schema and storage capacity, Preserve the candidate after probe failure and roll back applications against the current schema (+77 more)

### Community 4 - "Leased jobs and bounded audio decoding"
Cohesion: 0.05
Nodes (56): ADR 004 PostgreSQL work queue, Verified upload and fenced CPU processing, Bound G.711 decoding to one-second packets, Owner-bound storage key and no-follow file checks, Protocol v1. Never hand paths, containers or unverified bytes to a decoder., read_clip(), Source, Verify file size, digest and WAV header before decoding (+48 more)

### Community 5 - "Consent, evidence and AI spending"
Cohesion: 0.06
Nodes (67): ADR 006 separate consent-gated text process, Exact excerpts support auditable evidence at the cost of paraphrasing, Reused evidence can appear in multiple manifests, Monthly usage reservations, settlement and cost deferral, Revision manifests and reusable evidence checkpoints, Keep provider access separate from speech and audio storage, Bounded text packets and temporary labels, Per-request consent and eligibility checks (+59 more)

### Community 6 - "Owner-scoped repositories and clip storage"
Cohesion: 0.06
Nodes (69): asOwner(), pagination(), requireFresh(), Serialize owner operations with account revocation, Lock the owner row and recheck the session in one transaction, Account deletion, revocation and cleanup request, Recording consent, external AI preference and retention, accountStore() (+61 more)

### Community 7 - "Fastify security and session checks"
Cohesion: 0.05
Nodes (60): createApp(), Trust at most one configured proxy hop and bound socket lifetimes and request bodies, Apply no-store and a server-selected request identifier to responses, Require an exact permitted browser origin with credential sharing disabled, Request throttling before session resolution, Redacted logging with route templates and server request IDs, Fastify runtime dependencies and bounded PostgreSQL pool, Probe recovery and liveness isolation tests (+52 more)

### Community 8 - "API verification, supply chain and load tests"
Cohesion: 0.06
Nodes (51): Fastify OpenAPI 3.1 with bearer authentication, Isolated verification and image scans without CI access to the host, Check actual responses locally without new runtime dependencies, checkContracts(), Detect fields lost during response serialization, verifyCoverage(), Successful HTTP responses checked against OpenAPI, Reconcile legacy job references before enabling consumers (+43 more)

### Community 9 - "Release gates and fault recovery drills"
Cohesion: 0.1
Nodes (33): exercise(), expected_failure(), Check failed migrations and builds preserve the running service, fixture(), Verify the loopback Caddy endpoint with a private test CA, Exercise release primitives on an isolated loopback-only Compose project., Verify state survives worker loss and service restarts, Verify restored row counts and SQL constraints on a separate database (+25 more)

### Community 10 - "Reminder delivery and network policy"
Cohesion: 0.1
Nodes (27): Reject internal addresses, IP literals and unsafe relay URLs, A bridge network alone cannot enforce destination restrictions, Restrict mail, relay and text traffic through host firewall rules, Verify public Caddy ports and Docker forwarding on IPv4 and IPv6, Optional authorized public IPv4 HTTPS notification relay, Non-overlapping reminder delivery every ten seconds, deliver(), Lock owner and recheck eligibility before delivery with bounded retries (+19 more)

### Community 11 - "Typed HTTP schema helpers"
Cohesion: 0.33
Nodes (3): Authenticated companion endpoints with typed request and response schemas, list(), object()

## Knowledge Gaps
- **74 isolated node(s):** `Fault-injection checks for the production driver. No network or real Git changes`, `Manual host-side release manager for one private, bundled Compose stack.`, `Offline source checks, immutable scan tools and public dependency advisories.`, `Use only a new private socket and a disposable data directory.`, `Single-consumer loop. All queue transitions use the database clock.` (+69 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Consent-gated text extraction and local journals` connect `Consent, evidence and AI spending` to `Recording integrity and multilingual speech qualification`, `Identity, device trust and data boundaries`, `Companion timeline, journals and task lifecycle`, `Leased jobs and bounded audio decoding`, `Owner-scoped repositories and clip storage`, `Fastify security and session checks`?**
  _High betweenness centrality (0.107) - this node is a cross-community bridge._
- **Why does `Local CPU transcription with Faster Whisper and CTranslate2` connect `Recording integrity and multilingual speech qualification` to `Identity, device trust and data boundaries`, `Leased jobs and bounded audio decoding`, `Owner-scoped repositories and clip storage`?**
  _High betweenness centrality (0.078) - this node is a cross-community bridge._
- **Why does `P0 backend coverage and release gates` connect `Identity, device trust and data boundaries` to `Recording integrity and multilingual speech qualification`, `Host releases, backups and rollback`, `Consent, evidence and AI spending`?**
  _High betweenness centrality (0.069) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `Consent-gated text extraction and local journals` (e.g. with `Owner isolation and stale evidence after a correction` and `Current conversation facts with user edits and source revisions`) actually correct?**
  _`Consent-gated text extraction and local journals` has 6 INFERRED edges - model-reasoned connections that need verification._
- **Are the 12 inferred relationships involving `Companion workflows and version conflict handling` (e.g. with `Task deadlines, filtering and acknowledgement of invalidated evidence` and `Reminder scheduling, rescheduling and status filters`) actually correct?**
  _`Companion workflows and version conflict handling` has 12 INFERRED edges - model-reasoned connections that need verification._
- **Are the 7 inferred relationships involving `Local CPU transcription with Faster Whisper and CTranslate2` (e.g. with `Insert one transcription job when publishing a recording` and `Bounded retries for failed transcription jobs`) actually correct?**
  _`Local CPU transcription with Faster Whisper and CTranslate2` has 7 INFERRED edges - model-reasoned connections that need verification._
- **Are the 3 inferred relationships involving `asOwner()` (e.g. with `Verified active user and signed session resolution` and `Serialize journal updates by owner and recheck due work under a row lock`) actually correct?**
  _`asOwner()` has 3 INFERRED edges - model-reasoned connections that need verification._