# HTTP API v1

Use the [OpenAPI 3.1 document](../contracts/openapi.json) and [TypeScript paths and operations](../contracts/client.d.ts) for the future React Native client. TypeBox schemas in [contracts/schema.ts](../contracts/schema.ts) plus [health.json](../contracts/health.json) and Fastify route definitions are the inputs. Run `make contracts` to regenerate both outputs. Never hand-edit generated files.

## Transport and errors

The development base is `http://127.0.0.1:3000`. Use HTTPS in production. Send JSON only for operations with bodies. Additional fields, unrecognized query keys, stringified numeric inputs and supplied user IDs are rejected. The current body limit is 16 KiB. Successful responses are JSON. Request IDs are server-generated UUIDs in `X-Request-ID`. Responses disable caching.

Errors use `{"error":"not_found"}` with a stable code. Invalid input or proof returns 400, missing/expired authorization or invalid OTP 401, denied origins or stale authentication 403, missing or inaccessible objects 404, binding conflicts 409, oversized bodies 413, unsupported content types 415, throttling 429 with `Retry-After`, unexpected failures 500 and unavailable mail/auth 503. For list endpoints use `?limit=20&cursor=<last UUID>`. The limit is 1–50. Results use `items` and nullable `nextCursor` ordered by ascending UUID. Treat the cursor as opaque. No client query can override the session owner.

## Existing health contract

| GET | Success | Failure |
|---|---|---|
| `/health/live` | 200 `{"status":"ok"}` | Process unavailable |
| `/health/ready` | 200 `{"status":"ready"}` | 503 `{"status":"unavailable"}` |

The readiness check verifies access to migrated job, identity and binding columns. Only liveness crosses Caddy among the two probes. Neither checks SMTP, inference or physical hardware.

## Sign-up and sessions

1. POST `/v1/auth/otp/request` with `email`. Expect 202 and `{"ok":true}` for both new and existing addresses. SMTP is required outside injected tests. No code is returned.
2. POST `/v1/auth/otp/verify` with `email` and the eight-digit string `otp`. One successful verification creates a verified account or signs in to the existing account. Save the returned `token` as an opaque string in the platform credential store. `expiresAt` is an absolute UTC instant.
3. Send `Authorization: Bearer <token>` on every other v1 operation. The server accepts only signed Better Auth session credentials. Never URL-decode the token, log it, or substitute a user ID. Cookies and the library's generic HTTP handler are not exposed.
4. POST `/v1/auth/refresh` with no body to revalidate and return current session metadata. Sessions last seven days. Once 24 hours have elapsed since issue or extension, Better Auth extends expiry to seven days from refresh. The bearer stays unchanged. An expired session requires another OTP. A new verification creates an independent session.

| Method and path | Result |
|---|---|
| GET `/v1/auth/sessions` | Paginated active sessions with their ID, issue and expiry times and current flag. No tokens. |
| DELETE `/v1/auth/sessions/{id}` | Revoke that session immediately |
| POST `/v1/auth/sign-out` | Revoke the current session |
| GET or PATCH `/v1/me` | Verified identity and revision. PATCH accepts only `name` |
| GET or PATCH `/v1/settings` | Preferences and revision. PATCH requires at least one field |
| POST `/v1/exports` | 202 and tracking metadata. Reuses the owner's pending request |
| GET `/v1/exports/{id}` | Owner-only export status |
| DELETE `/v1/account` | Require `{"confirm":true}`. Return 202 and a deletion receipt |

Exports and account deletion require a session created within five minutes. Refreshing an old token does not qualify. Deletion immediately suspends sign-in, revokes sessions, releases bindings, clears consent preferences and cancels pending or ready exports. Warn users about unsynced offline copies. Tracking is implemented. Archive creation, final erasure and backup expiry are future worker tasks.

Settings default to `timezone=Asia/Kolkata`, `language=auto` (also `hi` and `en`), `notifications=false`, `recordingAcknowledged=false` and `externalAiOptIn=false`. Audio retention defaults to 7 days (0–3650, with zero intended to remove audio immediately after successful processing). Transcript retention defaults to 365 days (1–3650). The API persists these preferences. Enforcement and external processing are pending. An acknowledgment does not establish other people's consent.

## Pairing and transfer

The administrator provisions a UUID and a unique 32-byte Ed25519 public key in `hardware_keys` over a trusted channel. The private key stays on the pendant. Never accept a public key from the pairing request itself.

1. POST `/v1/devices/challenges` with `hardwareId` after secure BLE discovery. The response contains `id`, `message` and `expiresAt`. The current account and session own the challenge. It expires in 120 seconds. A replacement invalidates that owner's previous challenge for this hardware.
2. The app displays the selected pendant and requests approval. Future firmware must verify the hardware UUID and pairing purpose, require a local pairing gesture and sign the **exact UTF-8 bytes** of `pendant-pair-v1:<canonical UUID>:<base64url nonce>` with Ed25519. No trailing newline or pre-hash. The app relays the 64-byte signature as unpadded base64url.
3. POST `/v1/devices/pair` with `challengeId`, `signature`, `approved=true` and `name`. Expect 201 with the new binding ID. A submitted well-formed proof consumes the owner's challenge even on signature failure or binding conflict. Use a new challenge for retry.
4. One active pendant per user. Revocation prevents status writes and retains ownership. Unpairing releases the hardware and invalidates earlier challenges via a binding epoch. The next owner must prove possession again and receives a different binding ID. Earlier recordings stay with their original owner.

| Method and path | Result |
|---|---|
| GET `/v1/devices` | Paginated paired and revoked bindings |
| GET `/v1/devices/{id}` | One owned binding and its last report |
| POST `/v1/devices/{id}/status` | Update one or more reported fields on an active owned device |
| POST `/v1/devices/{id}/revoke` | Disable the binding and reserve the hardware |
| DELETE `/v1/devices/{id}` | Release a paired or revoked device, hide it from the active API |

Report fields are `batteryPercent`, `freeBytes`, `firmwareVersion`, `reportedConnection`, `reportedRecording` and `lastSyncAt`. Missing reports are null. `lastSeenAt` is server receipt time. The server authenticates the reporting account. It cannot independently observe the microphone, BLE link, consent or physical state. Pairing does not start capture. Remaining PRD routes such as recordings, journals and tasks are unimplemented.
