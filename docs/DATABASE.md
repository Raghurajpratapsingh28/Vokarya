# PostgreSQL and Prisma

[Prisma schema](../prisma/schema.prisma) contains the 23 models read from a freshly migrated cluster. Prisma Client 7.10.1 and `@prisma/adapter-pg` supply the runtime data layer for Better Auth, account operations, devices, readiness and transactions. The versioned [SQL files](../db/migrations/) own DDL. See [ADR 007](adr/007-prisma.md).

| Migration | Responsibility |
|---|---|
| 001_jobs | Original queue, scheduling indexes, job identity and lease constraint |
| 002_identity | Accounts, sessions, verification hashes, mail limits, settings, device identity, bindings and privacy requests |
| 003_memory | Recording metadata, transcripts, conversation evidence, AI results, journals, tasks, reminders and job reference checks |
| 004_binding_epoch | Transfer invalidation and session creation guard for pending deletion |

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
  users ||--o{ export_requests : requests
  users o|--o| deletion_requests : tracks
  devices ||--o{ recordings : captures
  recordings ||--o{ transcripts : versions
  transcripts ||--o{ transcript_segments : contains
  users ||--o{ conversations : owns
  conversations ||--o{ conversation_recordings : groups
  recordings ||--o{ conversation_recordings : sources
  conversations ||--o{ ai_extractions : derives
  users ||--o{ daily_journals : maintains
  conversations ||--o{ important_points : highlights
  transcript_segments ||--o{ important_points : supports
  users ||--o{ tasks : reviews
  transcript_segments o|--o{ tasks : supports
  ai_extractions o|--o{ tasks : suggests
  tasks ||--o{ reminders : schedules
  users ||--o{ jobs : scopes
  recordings o|--o{ jobs : transcribe
  conversations o|--o{ jobs : extract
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

The runtime role has six connections maximum. Each API process pools three. Runtime can manage auth records, settings, device bindings, challenges and request tracking. It can read hardware public keys and job IDs. There are no runtime content grants, DDL privileges, hardware registration or ledger writes. Scoped repository transactions lock the owner and recheck live sessions. SQL foreign keys protect relationships. The runtime role itself spans users, so application predicates remain essential.

## Job state machine

The schema enforces identity `(user_id,type,idempotency_key)`, attempt bounds and a lease exactly while running. Consumers and transitions remain planned.

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: Lease and increment attempts
  running --> succeeded: Commit result
  running --> queued: Transient failure below cap
  running --> failed: Permanent failure or exhausted attempts
  queued --> cancelled: Delete or withdraw consent
  running --> cancelled: Invalidate lease
  failed --> queued: Explicit authorized retry
  cancelled --> [*]
  succeeded --> [*]
```

Claim due work in a short `FOR UPDATE SKIP LOCKED` transaction. Fence completions with attempt and lease, persist results atomically, bound admission and retries, and keep only non-sensitive error codes.
