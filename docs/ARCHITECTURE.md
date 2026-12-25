# Backend architecture

## System

Solid edges describe the implemented foundation. Dashed edges describe planned application work. Resumable uploads land on a private volume and enqueue work in PostgreSQL. The worker runs lease recovery while it waits for Phase 4 handlers.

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
  API -->|owned jobs| DB
  Worker -->|recover expired leases| DB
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
  Script --> SQL[Ordered migrations 001 through 005]
  SQL --> Tables
  Routes --> Ingestion[recordings/service.ts]
  Ingestion --> Volume[recordings/volume.ts]
  Ingestion --> Client
  Ingestion --> Contract[contracts/jobs.json]
  Server --> Maintenance[recordings/maintenance.ts]
  Maintenance --> Ingestion
  Worker[worker/worker.py] --> Queue[worker/jobs.py]
  Queue --> Contract
  Queue --> Psycopg[Psycopg 3]
  Psycopg --> Tables
```

`api/src` owns HTTP orchestration. Account and device repositories use Prisma and transactional owner checks. The auth module integrates Better Auth. Recording handlers reserve, resume and verify individual clips. Journal handlers remain future work. `api/test` exercises the app without binding a socket. `contracts/` owns wire schemas, `db/` owns SQL migrations, `prisma/` owns ORM models and `worker/` owns local inference. `infra/` and the Compose files describe deployment. `scripts/` and `Makefile` provide operator commands. `docs/adr` captures choices and `docs/runbooks` covers recovery.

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
  W->>D: Recover expired leases
```

The API holds a user lock for bounded filesystem operations after each chunk arrives. Every path derives from UUIDs in a committed reservation. A renamed file stays linked to that reservation through a rollback. The server can recover it on a retry or maintenance pass. See [upload protocol](API.md#recordings) and [queue transitions](DATABASE.md#job-state-machine). Phase 4 will register the local speech handler. External extraction requires consent, minimization and budget controls.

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
