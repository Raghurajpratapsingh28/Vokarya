# Backend architecture

## System

Solid edges describe the implemented foundation. Dashed edges describe planned application work. Storage mounts exist without an upload path. The worker stays idle until it receives a termination signal.

```mermaid
flowchart LR
  Operator -->|health| API[Fastify]
  API -->|account and device transactions| ORM[Prisma Client]
  API --> Auth[Better Auth]
  Auth --> ORM
  Auth -->|configured SMTP only| Mail[Email relay]
  ORM --> DB[(PostgreSQL)]
  Migrate[One-shot SQL migration] --> DB
  API -->|mount| Disk[(Private recordings)]
  Worker[Idle Python worker] -->|read-only mount| Disk
  Client[External client] -->|HTTPS via Caddy| API
  API -.->|owned jobs| DB
  Worker -.->|CPU Faster Whisper and segments| DB
  Text[Planned extraction process] -.->|jobs and results| DB
  Text -.->|consented minimal text only| Luna[OpenAI Responses]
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
  Script --> SQL[Ordered migrations 001 through 004]
  SQL --> Tables
  Worker[worker/worker.py] --> Stdlib[Python signal and threading]
```

`api/src` owns HTTP orchestration. Account and device repositories use Prisma and transactional owner checks. The auth module integrates Better Auth. Recording and journal handlers remain future work. `api/test` exercises the app without binding a socket. `contracts/` owns wire schemas, `db/` owns SQL migrations, `prisma/` owns ORM models and `worker/` owns local inference. `infra/` and the Compose files describe deployment. `scripts/` and `Makefile` provide operator commands. `docs/adr` captures choices and `docs/runbooks` covers recovery.

## Ingestion sequence, planned

```mermaid
sequenceDiagram
  participant C as Authenticated client
  participant A as API
  participant V as Private volume
  participant D as PostgreSQL
  participant W as CPU worker
  participant X as Extraction worker
  participant L as OpenAI
  C->>A: Clip metadata, checksum and bytes over TLS
  A->>D: Check session, ownership, quota and clip key
  alt Matching durable clip
    A-->>C: Existing recording ID
  else Conflicting bytes
    A-->>C: 409 conflict
  else New clip
    A->>V: Stream, validate, sync and atomically rename
    A->>D: Commit recording and unique job together
    A-->>C: Durable recording ID
    W->>D: Lease one due job
    W->>V: Read locally
    W->>D: Save timestamped segments and finish job
    opt Consent, speech and remaining budget
      X->>D: Claim extraction and fetch necessary text
      X->>L: Minimal transcript text
      L-->>X: Structured suggestions
      X->>D: Validate evidence and save versioned results
    end
  end
```

Reconcile orphan files after a failed database commit. Never acknowledge until storage and metadata are durable. Recheck authorization, deletion and AI consent at job time. A failed extraction leaves transcripts accessible. Use capture time and user time zone for delayed uploads and rebuild affected days without overwriting human edits.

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
