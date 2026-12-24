# Verification

Run `make setup` then `make check` for Biome, Ruff, shell syntax, strict TypeScript, Node and Python unit tests, both builds, Compose config rendering, Prisma validation and generated OpenAPI and TypeScript drift. Run `make integration` separately. Both checks are included in CI.

## Disposable PostgreSQL

Install native PostgreSQL binaries on PATH, including `initdb`, `pg_ctl`, `createdb` and `psql`. Run as an ordinary user. The harness in `scripts/integration.py` creates a mode-private temporary cluster, uses only its own Unix socket, replaces inherited database URLs, migration credentials, PG and mail configuration and removes the cluster on exit. It needs local shared memory. Do not point tests at existing customer data.

- Run all migrations twice, check constraints and permissions with rollback-only `db/test.sql`, seed synthetic identities twice and check Prisma drift.
- Exercise OTP creation, keyed storage, expiry, attempt caps, cooldowns, hourly delivery quotas, concurrent replay, verified sign-in and signed session validation through Better Auth. A test-only memory transport receives synthetic mail. No external services are called. Test refresh, expiry, revocation and sign-out.
- Test authorization on every protected operation from the generated API registry. Verify two-user scope for device status, reads, pairing, unpair, exports, sessions, settings and deletion. Test invalid body and query fields, CORS, server-generated IDs, spoofed forwarding headers and throttling.
- Generate ephemeral Ed25519 keys in memory. Check invalid and expired proofs, replay, approval, revoked bindings, stale challenges across release and safe transfer. Run the actual HTTP smoke script on a temporary loopback listener. Reject sensitive markers in captured test output.
- In a second database load the URL solely from a temporary `.env`, run only 001, insert an unrelated historical job, then apply the full set twice. Check that the row survived and new invalid foreign keys fail. Deliberately modify a temporary SQL copy and confirm the ledger rejects it.

## Container checks

Run `make start`, `make status`, `make smoke` and `make migrate` twice. Check that migration exited zero and the worker remains idle. On a disposable stack, stop `db` with `docker compose -f compose.yaml -f compose.dev.yaml stop db`. Expect live 200 and ready 503. Use `start db` in the same command and retry smoke without an API restart. Follow the [backup drill](runbooks/backup-restore.md), then `make stop`. Validate TLS, production image and SMTP delivery separately in authorized environments.

## Remaining release gates

Verify provisioning and real BLE gesture policy, recording ownership, upload recovery, queue leases, encrypted restore, retention and completed export and deletion. Benchmark at least 30 consented Hindi, English and mixed clips for quality, memory, silence and processing-time ratio on ARM64. Verify no audio egress. For AI, require explicit opt-in, budget controls and evidence checks against at least 50 labeled cases including prompt injection, ambiguous dates, corrections and cancellations. See PRD section 11.
