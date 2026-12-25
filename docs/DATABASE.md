# PostgreSQL and Prisma

[Prisma schema](../prisma/schema.prisma) contains the 28 models read from a freshly migrated cluster. Prisma Client 7.10.1 and `@prisma/adapter-pg` supply the runtime data layer for Better Auth, account operations, devices, readiness and transactions. The versioned [SQL files](../db/migrations/) own DDL. See [ADR 007](adr/007-prisma.md).

| Migration | Responsibility |
|---|---|
| 001_jobs | Original queue, scheduling indexes, job identity and lease constraint |
| 002_identity | Accounts, sessions, verification hashes, mail limits, settings, device identity, bindings and privacy requests |
| 003_memory | Recording metadata, transcripts, conversation evidence, AI results, journals, tasks, reminders and job reference checks |
| 004_binding_epoch | Transfer invalidation and session creation guard for pending deletion |
| 005_ingestion | Reservations, capture sessions, file cleanup, AI state, leases, queue functions, consent cancellation and grants |
| 006_transcription | Fenced speech writes, segment times and quality, versioned conversation sources and extraction invalidation |
| 007_notes | Text worker role and lease checks, usage holds, incremental parts, corrections, hourly notes and journal invalidation |
| 008_companion | Edit versions, search, delivery guards, export grants, cleanup receipts and erasure |
| 009_review_guards | One active schedule, date-window cancellation and restricted AI candidate writes |

## Implemented ERD

```mermaid
erDiagram
  users ||--|| user_settings : initializes
  users ||--o{ sessions : opens
  users ||--o{ accounts : links
  sessions ||--o{ pairing_challenges : authorizes
  hardware_keys ||--o{ pairing_challenges : verifies
  hardware_keys ||--o{ devices : binds
  users ||--o{ devices : owns
  users ||--o{ removal_log : tracks
  users ||--o{ export_requests : requests
  users o|--o| deletion_requests : tracks
  devices ||--o{ recordings : captures
  recordings ||--o{ transcripts : versions
  transcripts ||--o{ transcript_segments : contains
  transcripts o|--o| conversation_recordings : pins
  users ||--o{ conversations : owns
  conversations ||--o{ conversation_recordings : groups
  recordings ||--o{ conversation_recordings : sources
  conversations ||--o{ ai_extractions : derives
  users ||--o{ daily_journals : maintains
  users ||--o{ hourly_notes : aggregates
  users ||--o{ journal_dirty : schedules
  jobs ||--o{ ai_usage : reserves
  transcripts ||--o{ ai_parts : partitions
  ai_usage ||--o| ai_parts : funds
  conversations ||--o{ important_points : highlights
  transcript_segments ||--o{ important_points : supports
  users ||--o{ tasks : reviews
  transcript_segments o|--o{ tasks : supports
  ai_extractions o|--o{ tasks : suggests
  tasks ||--o{ reminders : schedules
  users ||--o{ jobs : scopes
  recordings o|--o{ jobs : transcribe
  conversations o|--o{ jobs : extract
  recordings {
    uuid id PK
    uuid device_id FK
    text clip_id
    uuid capture_session_id
    date local_date
    bigint uploaded_bytes
    text status
    text ai_status
    timestamptz purged_at
  }
  transcripts {
    uuid id PK
    uuid recording_id FK
    int version
    text model_version
    text status
    text language
    float language_probability
  }
  transcript_segments {
    uuid id PK
    uuid transcript_id FK
    int ordinal
    int start_offset_ms
    int end_offset_ms
    timestamptz capture_start_at
    timestamptz capture_end_at
    float avg_logprob
    float no_speech_probability
    text text
  }
  conversation_recordings {
    uuid user_id FK
    uuid conversation_id FK
    uuid recording_id FK
    uuid transcript_id FK
  }
  jobs {
    uuid id PK
    uuid user_id FK
    text type
    text status
    int attempts
    int manual_retries
    timestamptz next_run_at
    uuid lease_token
    timestamptz lease_until
  }
  schema_migrations {
    text version PK
    text checksum
    timestamptz applied_at
  }
  verifications {
    uuid id PK
    text identifier UK
    text value
    timestamptz expires_at
  }
  otp_limits {
    text bucket PK
    timestamptz window_start
    int deliveries
  }
```

Verification and throttle rows can precede a user. Identity uses verified email and opaque database sessions. A trigger creates exactly one settings row per new account. Session deletion cascades to that session's pending challenges. Hardware public keys are operator-provisioned. A partial unique index permits one paired pendant per account, another reserves each paired or revoked hardware UUID until unpair. A release increments its epoch. A new binding never reassigns historical rows.

Composite foreign keys include `user_id` with referenced IDs. Device/clip, recording/version, owner/local journal date, extraction input/model/prompt version, task evidence, owner/reminder key and task/scheduled instant are unique. Tasks may be manual. Remove or detach dependent evidence before a selective purge. Keep UTC instants in `timestamptz`, explicit calendar dates in `date` and IANA zones with captures, journals and scheduled data. All Prisma connections force UTC. Do not infer a local day from ingestion time. Revision or version fields track mutable content. Audio remains on the private volume. Only metadata, checksum and opaque key enter PostgreSQL.

## Migration safety

Run `make migrate` from the root. The [URL loader](../api/src/db/url.ts) validates the same `DATABASE_URL` for the application, CLI and [migration command](../scripts/migrate.ts). The command passes connection settings to `psql` via its process environment. The bundled `db` host uses the Compose migrator. Other hosts use local `psql`.

The migration login needs schema ownership, permissions to create and alter `pendant_api`, and privileges to manage grants. Check these with the provider before applying migrations. For a `pendant_api` URL, separate migration credentials allow the first run to create that login with the password in the URL. For another URL user the runner creates a missing `pendant_api` as a non-login grant role. A separate custom runtime user needs those grants through membership provisioned by the database administrator. Existing passwords and role memberships are preserved. See [connection setup](DEVELOPMENT.md#database-connection).

The `psql` client executes ordered `NNN_description.sql` files in one transaction with an advisory lock, stop-on-error and SHA-256 drift checks. Do not edit applied files, run nontransactional DDL or use Prisma schema push/reset. After an additive migration, run `make models` on a development machine with PostgreSQL binaries, review changes, then `make check integration`. The CLI checks representable schema differences. SQL tests cover grants, checks and triggers beyond Prisma's model.

A database containing 001 jobs may lack any real owner or recording. Migration 003 preserves these rows without inventing identities. The three job FKs are validated immediately on clean installs. On nonempty upgrades they use `NOT VALID` to check new references while preserving legacy rows. Before enabling a consumer, reconcile every legacy target and owner against authoritative records under operator review. Then run `ALTER TABLE jobs VALIDATE CONSTRAINT jobs_owner` and repeat for `jobs_recording` and `jobs_conversation`. Block consumers until all three validate. The generated target columns route transcription jobs to recordings and extraction jobs to conversations. Never assign them in a Prisma create/update.

The runtime role has six connections maximum. Each API process pools three. Runtime can manage auth records, settings, device bindings, challenges and request tracking. It can read hardware keys, manage recording reservations and enqueue, cancel or retry jobs. The API role spans owners, so transactions lock the authenticated owner and recheck session ownership. The separate worker role has three connection slots and executes four queue and three speech functions with a restricted search path. The migration owner controls DDL and grants. The runner enables the worker login with its own password for Compose. Native installations can grant `pendant_worker` membership to a dedicated login. Migration 005 preserves historical rows without capture sessions. The recording API serves protocol v1 rows only.

## Job state machine

The schema enforces identity `(user_id,type,idempotency_key)`, attempt bounds and a lease exactly while running. The shared [JSON Schema](../contracts/jobs.json) records the job types, states, permitted transitions and policy used by TypeScript, Python and the PostgreSQL integration checks.

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: Lease and increment attempts
  running --> succeeded: Fenced transcript or extraction manifest
  running --> queued: Budget pause with attempt refunded
  running --> queued: Transient failure or expired lease below cap
  running --> failed: Permanent failure or exhausted attempts
  queued --> cancelled: Delete or withdraw consent
  running --> cancelled: Invalidate lease
  failed --> queued: One owner retry cycle
  failed --> cancelled: Deletion or withdrawal
  cancelled --> [*]
  succeeded --> [*]
```

The API inserts a transcribe job with key `transcribe:v1:<recording UUID>` inside the finalization transaction. `next_run_at` is the earliest eligible time, defaulting to now. The speech worker only claims transcription jobs and checks account, consent and target eligibility. An extraction queue entry requires an eligible conversation and external AI opt-in. The text consumer checks eligibility before every request. See [AI processing](AI.md).

`claim_job` locks one due row with `FOR UPDATE SKIP LOCKED`, increments the attempt and creates a new UUID lease token for 60 seconds. `heartbeat_job` renews every 20 seconds while a handler runs. `finish_job` checks the current token and database deadline before accepting the transition. The Python wrapper commits the result writer in that same transaction. An exception rolls back completion. A stale lease loses its right to write. Effects outside this transaction must be idempotent.

`recover_jobs` locks up to 50 expired rows per pass. Timeout or transient failure reschedules at 5, 10 and 20 seconds. The fourth attempt or permanent failure goes to failed. A single manual retry resets the cycle. Cancellation clears the token and lease immediately. The worker accepts SIGTERM, stops polling and signals an active handler to exit. The recognizer checks cancellation before inference and between segments. An abrupt exit relies on lease recovery.

## Transcript evidence and grouping

The job key `transcribe:vN:<recording UUID>` requests a positive transcript version. The API starts at 1. New recognition must use the next contiguous version. The user reprocessing endpoint reruns extraction against the current text. Retrying a failed attempt keeps the same version. Switching model weights never automatically rewrites historical results.

The worker calls `speech_source` using the current job and token. Inference holds no database transaction. The restricted `publish_speech` function locks the same user as the API and rechecks the live job, version, recording and consent. An existing equal or newer result cannot be replaced. New rows have ordered zero-based ordinals, offsets relative to original audio, absolute UTC times from the capture instant, language probability and model identity. Read the original text in ordinal order. Never assign a speaker from language detection. The lease must still win `finish_job` before commit. Failed or cancelled work leaves no partial evidence. The optional columns preserve historical rows.

Group by user, binding and capture session. Gaps of up to five minutes from one clip's end to the next start connect clips. Order by capture time and recording ID. A delayed bridge keeps the earliest group's ID, moves the links and retires merged groups. Each active membership pins the exact transcript through a composite owner, recording and transcript FK. A new result increments the conversation revision and invalidates superseded extractions. Titles start empty.

An opted-in group with ready speech gets one local `extract:v1:<conversation UUID>:<revision>` job. Only ready sources are eligible. The text worker rechecks the revision, current consent, operator switch, budget, quality and live source IDs. Deleting a recording removes its live membership and invalidates pending extraction. Remaining groups become incomplete pending review or regrouping. Source removal erases historical transcript versions. Backup expiry is separate.

## Extraction and journal storage

Migration 007 adds the separate `pendant_ai` role with three connection slots. The process uses two connections, one for queue control and one for dispatch, billing and local aggregation. A restricted source function supplies a bounded slice only under a current lease. The owner lock serializes reservation, correction, cancellation and publication. No lock spans the external request. The authenticated API reads evidence through scoped queries and uses `correct_segment` to create an immutable transcript version and rebind its conversation. A correction retains the source quality classification.

`ai_usage` tracks per-attempt reservations, UTC-month spending, actual token categories and pricing snapshots. `ai_parts` stores validated facts keyed by transcript and starting ordinal. `current_parts` joins only live memberships. The AI extraction row stores a revision manifest. A source change invalidates superseded manifests and removes replaced parts while keeping transcripts. `journal_dirty` is a coalesced local work list with one wake time per owner and day. `hourly_notes` groups by day, zone and local hour. `daily_journals.generated` remains independent of edited content. See [cost and recomputation rules](AI.md).

## Companion invariants

Migration 008 adds a separately versioned conversation title and task edit counter. Every task write advances `version`, including a worker revision of a pending candidate. `revision` and `edited_at` fence AI replacements of user data. The database cancels unsent reminders on closure, source loss, changed deadlines or notification opt-out and checks eligibility at scheduling and delivery. Session-level API writes and delivery lock the same owner before selecting the schedule. Identity remains unique per task and instant.

`companion_index` is a live view for search and export. Membership and deletion filters gate evidence, current AI results provide title fallbacks and dirty dates withhold stale journals. GIN expressions use simple tokenization on title, segment, point, journal and task text. PostgreSQL owns expression indexes outside Prisma. The API always adds the authenticated owner. SQL search is lexical. Unicode fallback and derived titles may scan visible rows. Measure plans before larger deployments.

Detachment clears old machine-only tasks, marks retained tasks invalidated and cancels pending reminders. Corrected text keeps prior transcript versions for review. Deletion and transcript expiry remove those versions, obsolete point rows and generated day data. Dirty dates rebuild from live sources. `removal_log` stores target IDs and pending recording references, without any text. Account cleanup requires all audio purges, then removes the owner and dependent rows in a transaction and retains the unlinked completion receipt. See [operations](runbooks/companion.md).

## Release guards

Migration 009 blocks updates by the text worker to reviewed task rows. It permits only unedited candidate suggestions and cancellations with a source and evidence key. The partial unique schedule index constrains scheduled rows only. Prisma introspection describes the reverse relation as singular. Query the reminders model by owner and task for all history. Check for conflicting schedules before migration. Resolve only with user approval. A change to the end of a deadline window cancels outstanding delivery as well.
