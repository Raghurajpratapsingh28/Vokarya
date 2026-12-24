# Graph Report - .  (2026-12-25)

## Corpus Check
- Corpus is ~14,635 words - fits in a single context window. You may not need a graph.

## Summary
- 251 nodes · 577 edges · 11 communities detected
- Extraction: 93% EXTRACTED · 7% INFERRED · 0% AMBIGUOUS · INFERRED: 38 edges (avg confidence: 0.87)
- Token cost unavailable. The local pipeline recorded zero counters because agent token usage was not supplied.

## Community Hubs (Navigation)
- [[_COMMUNITY_Deployment and recovery|Deployment and recovery]]
- [[_COMMUNITY_Owner transactions and pairing|Owner transactions and pairing]]
- [[_COMMUNITY_Recording and job relationships|Recording and job relationships]]
- [[_COMMUNITY_Email OTP and sessions|Email OTP and sessions]]
- [[_COMMUNITY_Mobile API contracts|Mobile API contracts]]
- [[_COMMUNITY_Fastify request security|Fastify request security]]
- [[_COMMUNITY_Prisma client and readiness|Prisma client and readiness]]
- [[_COMMUNITY_Identity and device schema|Identity and device schema]]
- [[_COMMUNITY_Testing and safe indexing|Testing and safe indexing]]
- [[_COMMUNITY_Recording and AI privacy|Recording and AI privacy]]
- [[_COMMUNITY_Python worker lifecycle|Python worker lifecycle]]

## God Nodes (most connected - your core abstractions)
1. `Strict TypeBox request and response schemas` - 26 edges
2. `registerRoutes()` - 24 edges
3. `Single-use Ed25519 proof of device possession` - 20 edges
4. `Disposable PostgreSQL integration suite` - 16 edges
5. `Owner transaction with row lock and session revalidation` - 15 edges
6. `Better Auth email sign-in with expiring single-use codes` - 15 edges
7. `Shared Prisma Client with PostgreSQL adapter` - 15 edges
8. `asOwner()` - 14 edges
9. `users · verified identities` - 14 edges
10. `Ordered SQL migrations with advisory lock and checksum verification` - 13 edges

## Surprising Connections (you probably didn't know these)
- `Binding epoch recheck after unique hardware insertion` --semantically_similar_to--> `Planned bounded job claims, lease fencing and capped retries`  [INFERRED] [semantically similar]
  api/src/devices/repository.ts → docs/DATABASE.md
- `Idle worker and orderly signal termination` --semantically_similar_to--> `Signal-driven app closure and database disconnect`  [INFERRED] [semantically similar]
  worker/worker.py → api/src/server.ts
- `Strict TypeBox request and response schemas` --references--> `TypeBox schemas and Fastify route definitions`  [EXTRACTED]
  contracts/schema.ts → docs/API.md
- `Disposable PostgreSQL integration suite` --references--> `Injected in-memory transport for isolated tests`  [EXTRACTED]
  scripts/integration.py → docs/adr/002-auth.md
- `AI Pendant backend overview` --references--> `Strict TypeBox request and response schemas`  [EXTRACTED]
  README.md → contracts/schema.ts

## Hyperedges (group relationships)
- **Shared database client across authentication, routes and readiness** — server_main, prisma_client, identity_adapter, routes_registerroutes, client_readiness [EXTRACTED 1.00]
- **Atomic consent withdrawal, export cancellation, device release and session revocation** — account_deletion, account_settings, account_export, device_release, account_revoke, owner_scope [EXTRACTED 1.00]
- **Device transfer requires fresh proof after unpairing** — security_pairing_transfer, device_challenge, device_pairing, device_epoch, device_release [EXTRACTED 1.00]
- **Required owner and generated target validation before job consumption** — database_jobs, database_users, database_recordings, database_conversations, database_legacy [EXTRACTED 1.00]
- **Single-use proof binds user, session, hardware and release epoch** — database_users, database_sessions, database_hardware_keys, database_pairing_challenges, device_epoch [EXTRACTED 1.00]

## Communities

### Community 0 - "Deployment and recovery"
Cohesion: 0.1
Nodes (41): Backend phase and handoff requirements, Existing process and database health contract, Public liveness probe, Public request and verification routes for email sign-in, Single-host backend architecture, Idle Python worker with read-only recording mount, Authenticated SMTP relay for transactional sign-in mail, Synthetic local database backup and isolated restore drill (+33 more)

### Community 1 - "Owner transactions and pairing"
Cohesion: 0.15
Nodes (30): Deletion request clears consent, cancels exports and revokes access, Reuse active export requests and track status by owner, Owner profile with revision tracking, Owner-scoped session revocation, Active session pagination and current session flag, Owner settings with timezone validation and consent, Expiring challenge bound to owner, session and hardware, Planned secure BLE and deliberate firmware approval gesture (+22 more)

### Community 2 - "Recording and job relationships"
Cohesion: 0.11
Nodes (30): Planned durable file rename and atomic recording and job commit, Planned authenticated clip ingestion, Planned rebuild by capture time and user time zone preserving manual edits, 001 jobs and lease constraints, 003 memory, evidence and job references, ai_extractions · versioned suggestions, conversation_recordings · group source links, conversations · owner-scoped groups (+22 more)

### Community 3 - "Email OTP and sessions"
Cohesion: 0.13
Nodes (26): OpenAPI with signed session authentication, Inbox compromise undermines email verification, Injected in-memory transport for isolated tests, securityConfig(), verifications · pre-account verification digests, Better Auth PostgreSQL Prisma adapter, Verified signed session and active account check, createIdentity() (+18 more)

### Community 4 - "Mobile API contracts"
Cohesion: 0.14
Nodes (22): Strict TypeBox request and response schemas, Account suspension, access revocation, release and export cancellation, Freshly created session required for sensitive account requests, Owner-scoped UUID cursor pagination, Export and account deletion request tracking, Owner-reported status on active device bindings, Signed session listing, refresh and revocation, Persisted profile, consent and retention preferences (+14 more)

### Community 5 - "Fastify request security"
Cohesion: 0.15
Nodes (13): createApp(), IP throttling before session checks, Explicit origin allowlist, Redacted logs with route templates and server request IDs, Liveness independence and readiness recovery test, failure(), Public error codes with HTTP status, required() (+5 more)

### Community 6 - "Prisma client and readiness"
Cohesion: 0.16
Nodes (17): TypeBox schemas and Fastify route definitions, Fastify application assembly independent of listener, Transactional account and device repositories, Validated public and authenticated route modules, Better Auth with Prisma PostgreSQL adapter, database(), readiness(), Readiness checks jobs, users and hardware binding epoch (+9 more)

### Community 7 - "Identity and device schema"
Cohesion: 0.23
Nodes (16): 002 verified identity, bindings and privacy requests, 004 binding epoch and deletion guard on session creation, accounts · linked identities, Partial uniqueness for active owner and reserved hardware, deletion_requests · account deletion tracking, devices · historical owner bindings, export_requests · owner export tracking, hardware_keys · operator-provisioned public registry (+8 more)

### Community 8 - "Testing and safe indexing"
Cohesion: 0.18
Nodes (12): Reviewed input allowlist with path and sensitive-content checks, Prepare a reviewed Graphify input tree without traversing the repository., stage(), Clean migrations and repeatable seed checks, Upgrade preserving existing jobs and rejecting migration drift, Model introspection or schema drift check, Sensitive test output rejection, Use only a new private socket and a disposable data directory. (+4 more)

### Community 9 - "Recording and AI privacy"
Cohesion: 0.17
Nodes (15): Planned usage metering, retries and monthly spending limit, Operator enablement and user opt-in for minimal text, Planned local schema and exact evidence checks with human review, Planned OpenAI Responses text processing, Transcribed instructions and model suggestions are untrusted, Planned isolated text extraction process, Physical consent and ownership checks before personal recordings, Single-host alpha avoids per-request object storage charges (+7 more)

### Community 10 - "Python worker lifecycle"
Cohesion: 0.24
Nodes (6): WorkerTest, Single CPU worker configuration, Idle worker and orderly signal termination, main(), Lifecycle only. No job claims, model downloads or network calls., validate_config()

## Knowledge Gaps
- **29 isolated node(s):** `Prepare a reviewed Graphify input tree without traversing the repository.`, `Use only a new private socket and a disposable data directory.`, `Lifecycle only. No job claims, model downloads or network calls.`, `Redacted logs with route templates and server request IDs`, `Single CPU worker configuration` (+24 more)
  These have ≤1 connection - possible missing edges or undocumented components.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Strict TypeBox request and response schemas` connect `Mobile API contracts` to `Deployment and recovery`, `Owner transactions and pairing`, `Fastify request security`, `Prisma client and readiness`?**
  _High betweenness centrality (0.183) - this node is a cross-community bridge._
- **Why does `Disposable PostgreSQL integration suite` connect `Testing and safe indexing` to `Deployment and recovery`, `Recording and job relationships`, `Email OTP and sessions`, `Mobile API contracts`, `Prisma client and readiness`?**
  _High betweenness centrality (0.175) - this node is a cross-community bridge._
- **Why does `Shared Prisma Client with PostgreSQL adapter` connect `Prisma client and readiness` to `Deployment and recovery`, `Owner transactions and pairing`, `Email OTP and sessions`, `Mobile API contracts`, `Identity and device schema`?**
  _High betweenness centrality (0.125) - this node is a cross-community bridge._
- **Are the 2 inferred relationships involving `Owner transaction with row lock and session revalidation` (e.g. with `Verified signed session and active account check` and `Binding epoch recheck after unique hardware insertion`) actually correct?**
  _`Owner transaction with row lock and session revalidation` has 2 INFERRED edges - model-reasoned connections that need verification._
- **What connects `Prepare a reviewed Graphify input tree without traversing the repository.`, `Use only a new private socket and a disposable data directory.`, `Lifecycle only. No job claims, model downloads or network calls.` to the rest of the system?**
  _29 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Deployment and recovery` be split into smaller, more focused modules?**
  _Cohesion score 0.1 - nodes in this community are weakly interconnected._
- **Should `Recording and job relationships` be split into smaller, more focused modules?**
  _Cohesion score 0.11 - nodes in this community are weakly interconnected._