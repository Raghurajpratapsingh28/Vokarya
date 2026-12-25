# Backend architecture

## System

Solid edges describe the implemented foundation. The external provider path is conditional. Resumable uploads land on a private volume and enqueue work in PostgreSQL. An independent CPU worker loads one model, recovers leases and consumes transcription jobs only.

```mermaid
flowchart LR
  Operator -->|health| API[Fastify]
  API -->|account and device transactions| ORM[Prisma Client]
  API --> Auth[Better Auth]
  Auth --> ORM
  Auth -->|configured SMTP only| Mail[Email relay]
  ORM --> DB[(PostgreSQL)]
  Migrate[One-shot SQL migration] --> DB
  API -->|resumable upload and verification| Disk[(Private recordings)]
  Worker[Python queue worker] -->|read-only mount| Disk
  Client[External client] -->|HTTPS via Caddy| API
  API -->|owned jobs, reminder inbox and export grants| DB
  API -. optional generic wakeup .-> Relay[Authorized operator relay]
  Worker -->|recover expired leases| DB
  Cache[(Pinned offline weights)] -->|read only| Worker
  Worker -->|transcripts, segments, conversation revision and eligible extraction jobs| DB
  Text[Text worker] -->|jobs, notes, usage and journal rollups| DB
  Text -->|enabled, consented and funded text only| Luna[OpenAI Responses]
```

## Runtime dependencies

```mermaid
flowchart TD
  Server[api/src/server.ts] --> Config[config.ts]
  Server --> App[app.ts]
  App --> Health[health/routes.ts]
  Health --> Schema[contracts/health.json]
  App --> Routes[Authenticated routes and public OTP]
  Routes --> Types[contracts/schema.ts]
  Routes --> Auth[Better Auth]
  Routes --> Owners[Account and device repositories]
  Server --> Client[Prisma Client]
  Health -->|injected probe| Client
  Auth --> Client
  Owners --> Client
  Client --> Pool[PrismaPg pool of three]
  Pool --> Tables[(PostgreSQL)]
  Config --> Env[DATABASE_URL from environment or root .env]
  PrismaCLI[prisma.config.ts] --> Env
  Migrator[scripts/migrate.ts] --> Env
  Migrator --> Script[db/migrate.sh]
  Script --> SQL[Ordered migrations 001 through 009]
  SQL --> Tables
  Routes --> Ingestion[recordings/service.ts]
  Ingestion --> Volume[recordings/volume.ts]
  Ingestion --> Client
  Ingestion --> Contract[contracts/jobs.json]
  Server --> Maintenance[recordings/maintenance.ts]
  Maintenance --> Ingestion
  Worker[worker/worker.py] --> Queue[worker/jobs.py]
  Worker --> Speech[worker/speech.py]
  Speech --> Decode[worker/audio.py]
  Decode --> FFmpeg[PyAV fixed mu-law codec]
  Speech --> Cache[worker/weights.py]
  Speech --> Inference[Faster Whisper CPU and CTranslate2]
  Speech --> Psycopg
  Queue --> Contract
  Queue --> Psycopg[Psycopg 3]
  Psycopg --> Tables
  Routes --> Companion[memory/routes.ts]
  Companion --> Read[memory/timeline.ts and points.ts]
  Companion --> Review[memory/tasks.ts and reminders.ts]
  Companion --> Export[memory/portability.ts]
  Read --> Client
  Review --> Client
  Export --> Client
  Maintenance --> Lifecycle[memory/lifecycle.ts]
  Lifecycle --> Client
  Maintenance --> Review
  Routes --> Notes[notes/repository.ts]
  Notes --> Client
  Text[worker/ai/worker.py] --> Queue
  Text --> Journal[ai/journal.py]
  Journal --> Psycopg
  Text --> Adapter[ai/provider.py]
  Adapter --> SchemaAI[ai/schema.py]
  Adapter --> SDK[OpenAI Responses SDK]
```

`api/src` owns HTTP orchestration. Account and device repositories use Prisma and transactional owner checks. The auth module integrates Better Auth. Recording handlers reserve, resume and verify individual clips. Notes routes expose owner-scoped transcripts, corrections, tasks, usage and journals. `api/test` exercises the app without binding a socket. `contracts/` owns wire schemas, `db/` owns SQL migrations, `prisma/` owns ORM models and `worker/` owns local inference. `infra/` and the Compose files describe deployment. `scripts/` and `Makefile` provide operator commands. `docs/adr` captures choices and `docs/runbooks` covers recovery.

## Ingestion sequence

```mermaid
sequenceDiagram
  participant C as Phone queue
  participant A as Fastify
  participant D as PostgreSQL
  participant V as Private volume
  participant W as Python worker
  C->>A: POST capture metadata and digest
  A->>D: Lock owner and check session, device, settings and quota
  alt Existing identity
    A->>V: Inspect partial or verify final file
    A-->>C: Existing offset or verified ID or conflict
  else New upload
    A->>D: Commit reservation and isolated storage key
    A-->>C: 202 with ID and offset zero
  end
  loop Each missing chunk
    C->>A: PUT offset and bounded bytes
    A->>D: Recheck owner and offset
    A->>V: Write partial and sync
    A->>D: Commit new offset
    A-->>C: 202 with next offset
  end
  C->>A: POST finalize
  A->>V: Verify WAV, length and SHA-256, rename and sync
  alt Crash before database commit
    A->>D: Recovery finds incomplete reservation
    A->>V: Recheck the renamed file
  end
  A->>D: Commit stored state and transcribe job together
  C->>A: Repeat finalize if acknowledgement was lost
  A-->>C: 200 stored after verification
  W->>D: Recover expired leases and claim one due transcription
  D-->>W: Owner, target and lease token
  W->>D: Fetch validated source metadata using token
  W->>V: Read exact private file, check structure, length and SHA-256
  W->>W: Decode locally and transcribe on CPU
  W->>D: Lock owner, recheck lease, live recording, consent and version
  alt Lease and target valid
    W->>D: Commit transcript, segments, grouping, eligible extraction and completion
  else Deleted, cancelled or expired
    W->>W: Discard computed result
  end
```

The API holds a user lock for bounded filesystem operations after each chunk arrives. Every path derives from UUIDs in a committed reservation. A renamed file stays linked to that reservation through a rollback. The server can recover it on a retry or maintenance pass. See [upload protocol](API.md#recordings) and [queue transitions](DATABASE.md#job-state-machine). The worker renews the lease during inference and keeps the model loaded across database reconnects. The [speech runbook](runbooks/worker.md) describes failures and output quality. External extraction requires consent, minimization and budget controls.

## Implemented device pairing

```mermaid
sequenceDiagram
  participant C as Future mobile client
  participant F as Future pendant
  participant A as Authenticated API
  participant D as Prisma and PostgreSQL
  C->>A: Request challenge for hardware UUID
  A->>D: Check registry and bind nonce to session and epoch
  A-->>C: ID, message and expiry
  C->>F: Request signature over secure BLE
  F-->>C: Ed25519 signature after approval gesture
  C->>A: Signature, challenge ID, name and approval
  A->>D: Lock owner, recheck session and consume challenge
  A->>A: Verify provisioned key, epoch, expiry and signature
  A->>D: Enforce one active device and reserved hardware
  A-->>C: New binding ID or error
```

The integration suite emulates both external parties with temporary keys. No physical device was used.

## Text extraction and daily rollup

```mermaid
sequenceDiagram
  participant API as Fastify
  participant PG as PostgreSQL
  participant T as Text worker
  participant R as OpenAI Responses
  API->>PG: Read current transcript even without AI
  opt Operator enabled
    T->>PG: Claim eligible conversation revision
    loop Unprocessed ready segments
      T->>PG: Check lease, account, live evidence and opt-in
      T->>PG: Reserve monthly cost under owner lock
      alt Budget available and consent still current
        T->>R: Temporary labels, text, capture time and zone
        R-->>T: Strict response and token usage
        T->>PG: Settle usage even for rejected results
        T->>T: Validate spans, intent, dates and actor
        T->>PG: Fence and checkpoint valid evidence
      else Paused or stale
        T->>PG: Defer or discard without sending
      end
    end
    T->>PG: Commit current manifest and complete live lease
  end
  API->>PG: Edits and deletions invalidate affected days
  T->>PG: Reconcile suggestions, hourly notes and daily journal
  T->>PG: Schedule local midnight pass
```

The text container has an independent database role and no shared filesystem with speech. See [AI contracts and limits](AI.md). No transcript or journal is passed through a speech-provider API.

## Review, delivery and erasure

```mermaid
sequenceDiagram
  participant Client as Companion
  participant API as Owner transaction
  participant DB as PostgreSQL
  participant Sweep as API maintenance
  participant Disk as Private volume
  Client->>API: Confirm current candidate version
  API->>DB: Save protected task and source
  Client->>API: Choose reminder instant
  API->>DB: Check preferences and deduplicate schedule
  Sweep->>DB: Recheck live account, task and preference
  opt Operator authorized a relay
    Sweep->>Sweep: Send generic wakeup with idempotency key
  end
  Sweep->>DB: Mark sent or schedule bounded retry
  Client->>API: Authorize export and request page
  API->>DB: Check session, digest, expiry and live sources
  API-->>Client: Private attachment and optional next cursor
  Client->>API: Delete conversation
  API->>DB: Fence leases, detach tasks, invalidate dates and record receipt
  Sweep->>Disk: Remove both paths and sync directory
  Sweep->>DB: Record purge and complete receipts
```

The API owns the authenticated inbox, reminder dispatch and storage sweeps. The Python text worker reruns affected dates locally. Neither model can schedule a reminder. See [ADR 009](adr/009-companion.md) and [mobile integration](P0.md).

## Manual release

```mermaid
flowchart LR
  CI[Main PR, push or manual CI] --> Checks[Isolated tests and image scans]
  Operator[Host operator] --> Lock[Exclusive release lock]
  Lock --> Archive[Fetch reviewed Git SHA]
  Archive --> Verify[Disposable checks and ARM64 builds]
  Verify --> Backup[Encrypted PostgreSQL backup]
  Backup --> Migrate[Transactional migration]
  Migrate --> Update[Changed application services only]
  Update --> Ready[Private readiness and HTTPS liveness]
  Ready -->|success| State[Save current and previous manifests]
  Ready -->|failure| Pending[Retain pending candidate]
  Pending -->|explicit rollback| Prior[Known-good images with current schema]
  Prior --> Ready
```

The CI job has no path to the host. See [release](RELEASE.md) and [topology](DEPLOYMENT.md).
