# HTTP API v1

Use the [OpenAPI 3.1 document](../contracts/openapi.json) and [TypeScript paths and operations](../contracts/client.d.ts) for the future React Native client. TypeBox schemas in [contracts/schema.ts](../contracts/schema.ts) plus [health.json](../contracts/health.json) and Fastify route definitions are the inputs. Run `make contracts` to regenerate both outputs. Never hand-edit generated files.

## Transport and errors

The development base is `http://127.0.0.1:3000`. Use HTTPS in production. Send JSON for metadata and raw bytes for recording chunks. Additional fields, unrecognized query keys, stringified numeric inputs and supplied user IDs are rejected. JSON bodies are limited to 16 KiB. Binary chunks are limited to 1 MiB. Successful responses are JSON except Markdown attachments. Request IDs are server-generated UUIDs in `X-Request-ID`. Responses disable caching.

Errors use `{"error":"not_found"}` with a stable code. Invalid input or proof returns 400, missing/expired authorization or invalid OTP 401, denied origins or stale authentication 403, missing or inaccessible objects 404, binding conflicts 409, oversized bodies 413, unsupported content types 415, throttling 429 with `Retry-After`, unexpected failures 500 and unavailable mail/auth 503. For list endpoints use `?limit=20&cursor=<last UUID>`. The limit is 1–50. Results use `items` and nullable `nextCursor` ordered by ascending UUID except for timelines, journals, search and export. Treat the cursor as opaque. No client query can override the session owner.

## Existing health contract

| GET | Success | Failure |
|---|---|---|
| `/health/live` | 200 `{"status":"ok"}` | Process unavailable |
| `/health/ready` | 200 `{"status":"ready"}` | 503 `{"status":"unavailable"}` |

The readiness check verifies access to migrated job, recording, identity and binding columns and checks filesystem capacity access. Only liveness crosses Caddy among the two probes. Neither checks SMTP, inference or physical hardware.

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

Exports and account deletion require a session created within five minutes. Refreshing an old token does not qualify. Deletion immediately suspends sign-in, revokes sessions, releases bindings, clears consent preferences and cancels pending or ready exports. Warn users about unsynced offline copies. Keep the returned deletion request ID for support. The backend finishes account erasure once files have been purged. Device and backup cleanup are separate.

Settings default to `timezone=Asia/Kolkata`, `language=auto` (also `hi` and `en`), `notifications=false`, `recordingAcknowledged=false` and `externalAiOptIn=false`. Audio retention defaults to 7 days (0–3650, zero requests deletion on the next sweep after successful transcription). Transcript retention defaults to 365 days (1–3650). The API persists these preferences. The minute sweep applies both preferences. External processing requires current opt-in, operator enablement and available budget. An acknowledgment does not establish other people's consent.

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

Report fields are `batteryPercent`, `freeBytes`, `firmwareVersion`, `reportedConnection`, `reportedRecording` and `lastSyncAt`. Missing reports are null. `lastSeenAt` is server receipt time. The server authenticates the reporting account. It cannot independently observe the microphone, BLE link, consent or physical state. Pairing does not start capture. Journal and task reads are independent of device reports.

## Recordings

Keep each clip in the phone’s encrypted queue until a **200 stored** response from initiation or finalization confirms the matching clip and SHA-256. A list entry, 202 response or completed network transfer alone is insufficient. Use the same authenticated account, active device binding and stable metadata on every attempt. Enable `recordingAcknowledged` through settings after the user acknowledges recording. This setting records a preference. The product must still obtain physical consent.

On the hourly sync or manual sync, submit each clip separately. Start with one concurrent clip per phone. Resume interrupted transfers after reconnecting, including older clips. Respect the shared limit of 120 requests per minute per IP and `Retry-After`. Keep a per-clip retry counter with exponential backoff and jitter. A batch can make progress even if one clip needs intervention.

### 1. Reserve or resume

POST `/v1/recordings` with the following JSON fields. All are required. Omit filenames and owner identifiers.

| Field | Meaning |
|---|---|
| `deviceId` | UUID of the paired binding returned by the API |
| `clipId` | Stable UUID from the clip producer, unique per binding |
| `sessionId` | Stable capture-session UUID shared by related clips, independent of the bearer session |
| `sequence` | Zero-based nonnegative safe integer, gaps and delayed arrival allowed |
| `captureStartAt` | UTC ISO timestamp ending in Z with up to three fractional digits, Unix epoch through server time plus five minutes |
| `captureTimezone` | IANA zone at capture, such as Asia/Kolkata, or UTC. The server derives the local calendar day from this zone |
| `durationMs` | 1,000–300,000 whole milliseconds. Target 1–5 minutes and allow short final clips |
| `codec` | `pcm_s16le` or `mulaw` in the exact WAV layouts below |
| `sizeBytes` | Entire file length including the header |
| `sha256` | Lowercase 64-character hexadecimal SHA-256 over the entire file |

Both formats use little-endian RIFF/WAVE, one channel and 16,000 samples per second. Use standard format and data chunk sizes with no extra metadata, padding, compression wrappers or trailing bytes.

| Codec | Layout | Required bytes | Five-minute maximum |
|---|---|---|---|
| `pcm_s16le` | PCM tag 1, 16-byte fmt, 16 bits, block 2, 32,000 bytes/s, data at byte 44 | 44 + 32 × durationMs | 9,600,044 |
| `mulaw` | μ-law tag 7, 18-byte fmt, zero extension length, 8 bits, block 1, 16,000 bytes/s, 4-byte fact sample count, data at byte 58 | 58 + 16 × durationMs | 4,800,058 |

A 202 returns `id`, `uploadedBytes` and `ingestion=uploading`. Resume at exactly that byte offset. A repeat of a committed clip returns 200 after a new integrity and job check. A repeated identity with a different digest, length, session, sequence, capture time, zone, codec or duration returns 409 `clip_conflict`. Never silently issue a fresh ID for a conflict. Deleted identifiers stay reserved.

### 2. Transfer bytes

PUT `/v1/recordings/{id}/bytes?offset=0` with `Content-Type: application/octet-stream`, accurate `Content-Length` and the raw byte slice. Omit Content-Encoding. Send 65,536–1,048,576 bytes per request, or a smaller final slice of at least one byte. Choose slices that fit the 15-second request timeout. The server buffers at most four active chunks per process, syncs the file before advancing the database offset and replies 202 with `id` and `uploadedBytes`. A fully repeated range must match on disk. Gaps and overlapping new bytes return 409. Repeat step 1 after a lost response to recover the authoritative offset.

### 3. Finalize and monitor

POST `/v1/recordings/{id}/finalize` with no body. Expect 200 after file verification, atomic rename, directory sync and database commit. An interrupted response is safe to retry. A temporary file can expire after 24 hours of inactivity. Repeat step 1 with identical metadata to restart an expired upload. A successful finalization reports `ingestion=stored`, initially `transcription=queued` and `aiProcessing=not_requested`. A separate CPU worker consumes queued transcriptions when its verified local model is available.

| Operation | Result |
|---|---|
| GET `/v1/recordings` | Metadata, descending capture time then UUID. Use the last ID as cursor. Restart pagination after deleting the cursor or syncing older clips |
| GET `/v1/recordings/{id}` or `/v1/recordings/{id}/status` | Same owner-only detail including original metadata, server ID, localDate, uploadedBytes, createdAt, revision, three states, attempts, nextRunAt and errorCode. Stored detail verifies file and job |
| POST `/v1/recordings/{id}/retry` | One manual retry cycle for a terminal failed transcription after ownership, settings and integrity checks. Other states return 409 |
| DELETE `/v1/recordings/{id}` | 200 with ok=true. Hide the row, fence active processing and schedule file cleanup. Subsequent reads return 404 |

Visible ingestion states are uploading, expired and stored. Transcription starts at not_queued. AI starts at not_requested. Further job states follow [the queue contract](../contracts/jobs.json). Revisions track recording changes. Poll the job state independently.

`transcription=succeeded` confirms a committed local result. This includes silence and uncertain speech. Transcript quality and text stay in private storage. The recording response includes job state, audioRetained and transcriptExpired. After intentional audio expiry metadata remains available. A repeated start or finalize returns 409 audio_expired. Never treat an expired row as evidence that a new upload was stored. For a ready conversation and an opted-in user, `aiProcessing=queued` means a versioned extraction job awaits the text worker. It pauses when external processing is disabled or over budget. Only opted-in text can leave through this worker. Revocation or deletion invalidates pending work. Terminal worker codes include `too_short`, `unsupported_audio`, `corrupt_audio`, `invalid_storage_key` and `unsupported_source`. Storage and inference retries can report `handler_error` or `lease_expired`. For integrity failures, retain the source and contact the operator before attempting a retry.

| Response | Client action |
|---|---|
| 400 malformed metadata or invalid chunk, 413 oversized, 415 unsupported media | Correct the request or encoder. A malformed WAV resets the upload offset |
| 401 session expired, 403 acknowledgment missing, 404 missing or inaccessible resource | Refresh authentication, confirm settings or check device binding |
| 409 offset_conflict, chunk_conflict or upload_incomplete | Reopen with original metadata, compare progress and resume |
| 422 hash_mismatch or length_mismatch | Verify the local source. Finalization resets rejected partials to zero |
| 429 rate_limited, upload_quota or recording_quota | Back off, finish open transfers or resolve capacity before retrying |
| 503 upload_busy, disk_pressure, recording_integrity or unavailable storage/database | Retain the source. Retry transient failures and escalate persistent integrity failures to the operator |

## Transcripts, notes, journals and usage

All operations require a current owner session. Read [the AI evidence contract](AI.md) for validation, time handling and stale results. Private transcript reads are available independently of the external switch, budget and provider health. Treat every returned string as untrusted display data.

| Method and path | Contract |
|---|---|
| GET `/v1/recordings/{id}/transcript` | Current visible transcript, recording and conversation IDs, version, quality, model, language and ordered source segments with original offsets and absolute capture times. 404 if unavailable, deleted or foreign |
| PATCH `/v1/transcript-segments/{id}` | JSON with current positive transcript `version` and nonblank replacement `text` up to 3,000 characters. Creates a new immutable version and segment IDs. Returns its transcript `id`. A stale or foreign segment returns 404. Refetch before editing again |
| GET `/v1/conversations/{id}/notes` | Current revision, title, state and evidence-backed facts with source/version metadata. Cursor and limit paginate validated batches. A batch can have multiple facts or none. Check nextCursor. Order evidence by capture time and restart if revision changes |
| GET `/v1/journals/{day}` | ISO local calendar date. Summary, hourly groups, evidence, state, closed flag, version and protected user content. 409 recomputing while due or invalidated. 404 for an absent owner day |
| GET `/v1/tasks` | Cursor-paginated owner tasks with lifecycle status, candidate kind, owner, source segment, priority, timing phrase, local date/window, optional instant and uncertainty. Evidence includes the exact excerpt when the source is current. A matched cancellation links to the retraction. No implicit reminder |
| GET `/v1/ai/usage` | UTC month, measured input/output tokens, charged and held micro-INR and budget-paused flag. One rupee equals one million micro-INR |

A recorded statement never constitutes approval of an external action. Transcription results, committed task suggestions and generated notes can become available at different times. An incomplete journal can still contain useful evidence.

## Companion workflows

API v1.1 adds operations and response fields to v1. All paths below start at `/v1` and require the signed bearer. Use the generated client for request and response shapes. On 409 `version_conflict`, fetch the new resource and ask the user to resolve any conflicting edits. Never retry a destructive operation with a silently updated version. A stale segment returns 404 under the older correction contract.

### Today, timeline and navigation

- GET `/today` uses the profile timezone. It returns the paired device or null, sync counts for all known clips, the local day, journal state and summary, five highlights and ten upcoming confirmed tasks. Processing counts include queued and running clips. Failure counts include expired uploads. These counts exclude unsent phone data. Combine with the local queue and show the age of device reports.
- GET `/recordings`, `/conversations`, `/journals`, `/points`, `/tasks` and `/search` accept inclusive `from` and `to` calendar dates. Example `GET /v1/conversations?from=2026-12-01&to=2026-12-31&limit=10`. Timeline order is descending capture start with a descending UUID tie-breaker. A conversation matches if any member starts within the requested local dates. Journal pages descend by unique day. Task ranges filter deadline start. A missing anchor after a deletion may require restarting pagination. Use the returned cursor verbatim with the original filters. Refresh the first page after synchronization because late clips can move a conversation.
- GET `/conversations/{id}` gives editable title, `titleVersion`, group `version`, languages and chronological sources with recording IDs, current transcript IDs and versions, quality, transcription and AI states. Fetch evidence from `/conversations/{id}/notes`. PATCH the detail with `{"version":1,"title":"Design review"}` using **titleVersion**. A title change leaves processing intact.
- GET `/conversations/{id}/transcript` pages through full current transcripts in recording order, default three clips, maximum five per page. Restart on a changed conversation version. Within each recording use segment ordinal, absolute capture times and millisecond offsets. GET `/recordings/{id}/transcript?version=1` opens the original while live. Omit version for current text.
- PATCH `/transcripts/{id}` accepts `segmentId`, `version` and `text`. It also checks the segment belongs to this transcript. Both correction routes replace the pinned version, clear obsolete results and enqueue eligible extraction under current consent. Inform users of this before saving. Explicit POST `/conversations/{id}/reprocess` with the group `{"version":2}` invalidates cached extraction for this group and returns 202 with the next revision. It can incur a new charge. An opt-out returns 403, no ready speech returns 409. An operator pause leaves eligible work queued. Failed speech uses the recording retry operation.
- GET `/journals` lists available days. Fetch yesterday or tomorrow using calendar arithmetic in the displayed zone. PATCH `/journals/{day}` accepts `{"version":2,"text":"Review complete"}`. Send at most 8,000 characters within the JSON limit. Display `userContent.text` alongside the generated summary. Hour items include evidence for decisions, ideas and open questions. Day detail includes up to 50 completed tasks and ten upcoming tasks. Use the task API for additional results. Mark pending, incomplete, recomputing or missing days clearly. Only a closed day with all known sources processed can be ready.
- GET `/points` supports `conversationId` and `bookmarked=true|false`. Follow the original segment, recording and capture references. PATCH `/points/{id}` with the current version and `bookmarked`, `text` or both. DELETE the same resource to hide the point, including from generated point lists after a rerun. Removing a point leaves its source transcript intact. A user annotation may differ from the source quote.
- GET `/search?q=project&limit=20` searches live conversation titles, current source segments, generated journal summaries, edited notes, points and task title or description. Keywords use PostgreSQL simple token matching with an additional literal Unicode substring check. Results carry type, ID, local date when known and source links. Order is kind then UUID. Search terms are private. Disable request URL collection in proxies, crash reports and analytics.

### Task review and delivery

GET `/tasks` accepts `filter=today|tomorrow|this_week|upcoming|no_date|completed|candidates`, `status`, `priority`, `q`, date range and page parameters. Calendar filters show confirmed tasks whose local deadline or date window overlaps the period. The week runs Monday through Sunday. Upcoming starts today. Completed and candidates select the respective statuses. A plain list includes dismissed and cancelled tasks. Search here also matches owner. GET `/tasks/{id}` opens the task and available evidence.

POST `/tasks` creates a confirmed manual task with 201. Owner defaults to unknown. The client may set me, a name or unknown. A deadline requires an ISO local date and IANA timezone. Supply either a 24-hour local time or an inclusive through date. A nonexistent or repeated DST wall time returns 400. Choose another unambiguous time. Example

```json
{"title":"Check inventory","description":"Count supplies","owner":"me","priority":"high","deadline":{"date":"2027-01-05","time":"09:30","timezone":"Asia/Kolkata"}}
```

PATCH `/tasks/{id}` with current version and changed fields only. Set deadline to null to clear it. Confirm with `{"version":1,"status":"confirmed"}`. A suggestion may be confirmed, dismissed or cancelled. A confirmed task can be completed or cancelled. Explicitly setting confirmed reopens a closed task. Edited and confirmed tasks survive reruns. When evidence changes, reviewed tasks can be detached with `evidenceInvalidated=true`. Review the contents before PATCH with `acknowledgeInvalidation=true` and a matching version. DELETE removes a task and suppresses the same suggestion identity. It never deletes the transcript.

POST `/tasks/{id}/reminders` explicitly schedules an absolute instant for a confirmed task. Example

```json
{"scheduledAt":"2027-01-05T03:30:00Z","timezone":"Asia/Kolkata"}
```

- Notifications must be enabled. Use a future timestamp with offset. Display the instant in the supplied timezone. A profile timezone change keeps that instant. Duplicate schedules return the same row. One pending schedule is supported per task.
- GET `/reminders` filters by `taskId` and `status=scheduled|sent|cancelled|failed`. GET with `status=sent` is the private inbox. Persist seen reminder IDs locally and check all pages. PATCH `/reminders/{id}` with the schedule and current version. Save the returned replacement ID. DELETE cancels an unsent schedule. A changed deadline, closed task, evidence invalidation or notification opt-out cancels pending delivery. Reschedule explicitly when needed.
- Default delivery records a generic message in the inbox. Sent means server delivery to the inbox or acceptance by the optional relay. It cannot certify OS display. The [delivery runbook](runbooks/companion.md) covers native requirements and recovery.

### Private export and deletion

1. With a fresh session, POST `/exports` without a body. Keep the 202 request ID. GET `/exports/{id}` for status. A pending request awaits authorization for up to 15 minutes.
2. POST `/exports/{id}/authorize` with `{"format":"markdown","day":"2026-12-25"}` for a journal day, or `{"format":"json"}` for the account. Both formats support either scope. A new grant replaces the prior one. The random grant is tied to this owner, request and session and expires within five minutes. Never put it in a URL.
3. POST `/exports/{id}/download` with the grant in the JSON field `token` and the same bearer header. Save attachments privately. Follow `X-Next-Cursor` in the optional body field `cursor` until absent. Each page has up to 20 records. JSON also returns `nextCursor`. Combine the items of successive JSON pages or append Markdown. Each page reads current visible data. Restart if records change or authorization expires. Expect 409 during journal recomputation, 410 for expiry or 404 for an unknown or cleared grant.
4. Account exports include profile, preferences, device metadata, active recordings and transcripts, conversations, journal hours, points, tasks and noncancelled reminders. Day exports select records by local date, with evidence-linked tasks also included on the source day. No raw audio, passwords, storage paths or session credentials are included.

DELETE `/recordings/{id}` or `/conversations/{id}` returns `ok`, `removalId` and `offlineCleanupPending`. Deleting a group deletes all its associated clips. GET `/removals/{removalId}` tracks pending or complete server cleanup. DELETE `/account` returns a separate 202 receipt and revokes sessions immediately. Support can verify completion by receipt ID. There is no anonymous receipt lookup. These responses cannot confirm remote device cleanup. Stop retries, securely clear affected local copies and cached exports, cancel native alarms and reconcile with the pendant on reconnect. See [retention and restore](runbooks/companion.md).

## Release examples

Examples below assume a dedicated development instance with synthetic data. Use a local protected header file containing the signed bearer header for authenticated requests. Do not put tokens on the command line or include them in trace output. Use the real HTTPS base only after operator approval.

```bash
BASE=http://127.0.0.1:3000
curl --fail-with-body "$BASE/health/live"
read -r -p 'Path to a mode 0600 synthetic session header file > ' AUTH_FILE
curl --fail-with-body -H "@$AUTH_FILE" "$BASE/v1/today"
curl --fail-with-body -H "@$AUTH_FILE" "$BASE/v1/recordings?limit=10"
curl --fail-with-body -H "@$AUTH_FILE" "$BASE/v1/tasks?limit=10"
```

Expect 200 on successful reads. Use nextCursor only with the same filters. On 401 reauthenticate, on 409 refresh state and resolve the conflict, and on 429 wait for Retry-After. A 413 at the gateway can precede a JSON response. Keep all chunks within the documented limit. Reminder responses represent server-side delivery. Changes to either end of a deadline window cancel outstanding alarms. A new alert requires an explicit future schedule.
