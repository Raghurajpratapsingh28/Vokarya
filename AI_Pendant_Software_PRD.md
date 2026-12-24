# AI Pendant — Software Product Requirements Document

| Item | Detail |
|---|---|
| Version | 1.0 |
| Date | 25 December 2026 |
| Status | Proposed MVP specification |
| Product | Personal AI memory and productivity assistant |
| Initial platform | iOS and Android smartphones |
| Language priority | Hindi, English and mixed Hindi-English conversations |
| Initial deployment | Oracle Cloud, 1 OCPU and 6 GB RAM |
| Product owner | Raghuraj Pratap Singh |

> This document defines the software product and its integration with a recording pendant. Hardware design, component selection, battery sizing, custom PCB manufacturing and enclosure design are separate workstreams. No services are deployed by this document.

## 1. Product overview

The product enables a user to capture their daily spoken thoughts and consented conversations with a wearable pendant, synchronize the audio to a smartphone, and automatically turn it into an organized personal journal and actionable tasks.

The pendant records audio. The smartphone serves as the communication gateway. The backend performs speech-to-text inference using a self-hosted model, then sends the resulting text to an AI language model for extraction and summarization. The mobile application gives users a single place to review their conversations, daily notes, important information and commitments.

### 1.1 Problem statement

- People forget important information, conversations, ideas and commitments made throughout the day.
- Manually writing notes interrupts conversations and creates additional work.
- Audio recordings are difficult to search, organize and convert into actions.
- Generic summaries can lose deadlines, ownership and context.

### 1.2 Product objectives

- Make permitted voice capture and synchronization reliable throughout the day.
- Preserve readable, timestamped conversation transcripts.
- Automatically extract accurate, useful notes, decisions, ideas and tasks.
- Organize tasks by deadlines, priority and completion status.
- Keep the user's recorded audio under the product owner's infrastructure, with clear controls over what text is shared with the AI provider.
- Maintain a low operating cost for a personal-use MVP.
- Build a modular backend that can scale without changing the mobile app or pendant protocol.

### 1.3 Target users

| User | Primary use case |
|---|---|
| Students | Lecture notes where recording is permitted, revision points, academic deadlines |
| Professionals | Consented meetings, follow-ups and personal reminders |
| Founders | Ideas, product decisions, action items and project discussions |
| Personal users | Voice journaling, appointments, plans and daily memory |

Initial launch is a single-user personal alpha. The data model and authorization boundaries should support multiple users from the beginning. Workplace recordings must comply with the employer's policies and applicable consent requirements.

## 2. Scope and priorities

P0 = required for MVP. P1 = after a stable MVP. P2 = future enhancements.

| Feature | Priority |
|---|---|
| Secure account and pendant pairing | P0 |
| Bluetooth audio transfer, offline queue and retries | P0 |
| Explicit recording controls and visible status | P0 |
| Self-hosted audio transcription | P0 |
| Full conversation transcript and timeline | P0 |
| Hourly AI-generated notes and candidate tasks | P0 |
| Daily journal, summary, key points and decisions | P0 |
| Task review, editing, completion and reminders | P0 |
| Basic keyword search | P0 |
| Data export, deletion and retention controls | P0 |
| Device health and synchronization status | P0 |
| Speaker diarization and manual speaker names | P1 |
| Website with matching core features | P1 |
| Semantic search and AI chat with memories | P1 |
| Calendar export, weekly and monthly insights | P1 |
| Advanced integrations and multi-device support | P2 |

### 2.1 MVP boundaries

- One actively paired pendant per user for the initial release.
- React Native smartphone app for iOS and Android. A web application is planned after the mobile experience is reliable.
- Audio is collected only while recording is enabled and appropriate consent is in place.
- User review is required before an AI-suggested commitment creates a reminder or calendar item.
- No live video, call interception, covert recording, voice cloning, automated meeting attendance or automatic external communication.
- No medical, legal or financial decision automation.
- No custom AI model training in the MVP.

### 2.2 Initial product assumptions

- The chosen pendant can deliver timestamped, ordered audio clips over Bluetooth Low Energy (BLE).
- The product targets waking-day recording. Actual recording duration depends on the hardware and battery.
- A phone generally remains near the pendant and has periodic network access.
- Hourly cloud synchronization is a target. Mobile operating systems and connectivity may delay it.
- The first server uses the user's proposed Oracle configuration. Its ability to keep up with transcription must be measured before committing to production workloads.

## 3. User experience

### 3.1 Information architecture

| Screen | Main capabilities |
|---|---|
| Onboarding and sign-in | Create an account, explain recording permissions, consent, data handling and pairing |
| Home / Today | Recording status, device battery, last sync, processing progress, today’s summary, pending tasks and important points |
| Conversations | Chronological list with time, title, language, processing status and search |
| Conversation detail | Full transcript, key points, decisions, tasks, original timestamps, edit and delete options |
| Daily journal | Date navigation, summary, important points, ideas, decisions, unresolved questions and related conversations |
| Tasks | Today, tomorrow, this week, upcoming, no date and completed views |
| Task review | Original statement, assigned owner, deadline, evidence and confirm/edit/dismiss actions |
| Device | Pair/unpair, device battery, free storage, microphone/recording status, sync progress, last transfer and firmware version |
| Settings | Profile, notification preferences, time zone, language, recording privacy, retention, export and account deletion |

### 3.2 Design principles

- Mobile-first, fast and easy to use with one hand.
- Prioritize essential information and a clear daily timeline.
- Provide prominent recording, pause and sync indicators.
- Clearly label AI-generated suggestions and incomplete processing.
- Support light and dark modes, accessible text sizes, screen readers and safe-area layouts.
- Avoid exposing sensitive transcript content in lock-screen notifications by default.

## 4. System architecture

```mermaid
flowchart TD
    P["Pendant audio clips"] -->|"Secure BLE"| M["React Native app"]
    M --> Q["Encrypted local upload queue"]
    Q -->|"HTTPS uploads"| A["Node.js backend API"]
    A --> S["Private audio storage"]
    A --> J["Durable job queue"]
    J --> T["Python transcription worker"]
    S --> T
    T --> D[("PostgreSQL")]
    T --> L["AI text processing worker"]
    L -->|"Transcript text"| AI["GPT-6 Luna API"]
    AI -->|"Validated notes and tasks"| L
    L --> D
    D --> A
    A --> M
    A --> W["Future web app"]
```

### 4.1 Data flow

1. The user explicitly starts recording on the pendant or in the companion app, subject to device support.
2. The pendant records short clips with timestamps, unique identifiers and sequence numbers.
3. The phone receives available clips over BLE, verifies their integrity and saves them to persistent app-controlled storage.
4. The phone attempts to upload accumulated clips approximately every hour and retries when connectivity returns.
5. The backend authenticates the user, validates the clip, stores it durably and creates a transcription job.
6. A Python worker processes the audio locally using Faster Whisper.
7. The transcription worker persists timestamped text in PostgreSQL and queues AI processing.
8. The AI worker submits relevant transcript text to GPT-6 Luna, validates the structured response and persists extracted information.
9. The backend makes transcripts, summaries and task suggestions available through authenticated APIs.
10. Daily aggregation combines processed conversation notes and tasks into a daily journal. A late-arriving clip triggers an update to the affected local calendar day.

### 4.2 Architecture decisions

| Layer | Proposed technology | Rationale |
|---|---|---|
| Smartphone app | React Native + TypeScript | Cross-platform experience |
| BLE integration | react-native-ble-plx and native background integration where required | Pendant communication |
| Local state | SQLite and app-private file storage with appropriate encryption | Persistence across restarts and network loss |
| Backend API | Node.js + TypeScript | Authentication, ingestion and user-facing API |
| Speech-to-text | Python + Faster Whisper (CTranslate2) | Self-hosted multilingual inference |
| Audio preprocessing | FFmpeg + optional VAD | Standardized audio and silence detection |
| AI processing | OpenAI Responses API, gpt-6-luna | Cost-efficient text processing and structured outputs |
| Database | PostgreSQL | Application data, durable job state and basic search |
| Audio storage | Private persistent volume for single-user alpha | Simple initial deployment, separate from database |
| Scalable storage | Private OCI Object Storage or compatible object storage | Future migration if needed |
| Queue | PostgreSQL-backed persistent jobs initially | Avoid unnecessary infrastructure on the small VM |
| Deployment | Docker Compose on Oracle Cloud | Separate services and reproducible setup |
| Observability | Structured operational logs, health checks and resource metrics | Diagnose failures and capacity |
| Web experience | Next.js (P1) | Browser access to the same backend APIs |
| Semantic search | pgvector and embedding model (P1) | Retrieval of relevant memories |

Use compatible ARM64 builds on an Ampere instance. Verify the transcription model, runtime and image architecture on the intended server.

## 5. Functional requirements

### FR-01 — Authentication and account management (P0)

- Allow users to create an account, sign in, sign out and manage sessions.
- Use a secure authentication mechanism. Email OTP is a proposed default for the mobile experience.
- Store authentication tokens in the platform secure credential store.
- Every API request must be authorized against the authenticated user's data and device ownership.
- Support account export and deletion.

**Acceptance criteria:** User A cannot retrieve, change or delete any User B recording, transcript, task, device or export by guessing identifiers.

### FR-02 — Device pairing and status (P0)

- Discover compatible nearby pendants, pair only with the user's approval and bind the pendant to their account.
- Display the device name, connection state, battery percentage when available, storage, recording status and last successful synchronization.
- Allow users to reconnect or invalidate an old pairing.
- Authenticate device ownership, use secure BLE pairing/bonding, and prevent unauthorized devices from receiving recordings or starting capture.

**Acceptance criteria:** The app rejects unbound devices, reconnects to an authorized pendant, and recovers after Bluetooth is toggled without automatically losing unsynchronized audio.

### FR-03 — Recording and privacy controls (P0)

- Support explicit start, pause and stop actions. Keep the UI aligned with confirmed device state.
- Show active recording status and indicate loss of communication with the pendant.
- Respect a hardware mute/stop control. The software must not override it.
- Explain recording and cloud-processing consent during onboarding.
- Let the user pause recording in private or confidential settings. Provide a quick way to delete an accidental recording before processing where feasible.
- Recording status on the physical device must remain visible while it is capturing audio.

**Acceptance criteria:** Pausing recording prevents new clips from being captured after the current bounded buffer is safely finalized. No recording begins silently in response to app launch or device reconnection.

### FR-04 — Audio clip transfer and offline synchronization (P0)

- Accept short clips with a stable clip ID, sequence number, capture start time, duration, codec, byte size and integrity checksum.
- Initially target 1–5 minute clips of mono audio. Use 16 kHz speech-oriented audio for the first prototype. Confirm the final codec with firmware and transcription tests.
- Persist incoming clips locally before acknowledging receipt to the pendant.
- Resume interrupted transfers and deduplicate clips by device and clip ID.
- Queue uploads when the phone is offline. Retry with backoff and network constraints.
- Attempt cloud upload approximately once per hour. Also support a manual Sync now action.
- Use iOS Core Bluetooth background support and native background transfers where appropriate. On Android, use the appropriate companion-device/background or foreground service mechanisms. Never assume a JavaScript timer will reliably wake a suspended app.
- Show pending, transferring, uploaded and failed states, and notify the user when intervention is necessary.
- Do not delete the last durable copy before an integrity-verified acknowledgement. The phone may acknowledge durable local receipt to the pendant. The phone retains its copy until backend acknowledgement.

**Acceptance criteria:** After a two-hour network outage and an interrupted transfer, all test clips eventually reach the backend intact and exactly one logical recording exists per clip ID.

### FR-05 — Audio ingestion and storage (P0)

- Require authenticated upload requests and verify device ownership.
- Validate supported formats, content length, hash, timestamps and configured size limits.
- Store files outside publicly accessible paths with per-user isolation.
- Use idempotent upload requests, unique constraints and atomic finalization to prevent duplicate records.
- Create a durable transcription job after successful storage.
- Report individual recording status and clear actionable errors.
- Provide upload quotas, rate limits, disk-space safeguards and cleanup of abandoned partial uploads.

**Acceptance criteria:** A repeated upload of the same clip returns its original recording ID. Conflicting bytes for the same ID are rejected.

### FR-06 — Self-hosted speech-to-text (P0)

- Run Faster Whisper within a dedicated Python worker on the Oracle instance. No external transcription API is required by the proposed architecture.
- Start with a multilingual Tiny or Base model in CPU INT8 mode if compatible and supported by the target runtime. Compare models using representative Hindi, English and mixed-language clips.
- Load the model once per worker, limit worker concurrency initially to one, and avoid competing heavily with the API service.
- Preprocess incompatible audio locally using FFmpeg. Use voice activity detection to skip clear silence where appropriate without discarding meaningful short speech.
- Preserve original-language text, capture times and available segment offsets.
- Persist transcript segments before passing text to the AI worker.
- Mark blank, low-quality, incomplete or failed clips appropriately. Avoid generating notes for silence.
- Allow users to correct transcript text. Reprocess affected notes explicitly after a correction.

**Acceptance criteria:** Transcription processes test audio locally, preserves its chronological segment information and language content, and returns a recoverable failed state for corrupt audio. Network inspection confirms audio is not sent to the external LLM API.

### FR-07 — Conversation organization (P0)

- Group adjacent clips by recording session and meaningful time boundaries.
- Keep a stable relationship between each transcript segment and its source recording.
- Display sessions chronologically with capture times and AI-generated descriptive titles.
- Allow users to edit conversation titles, inspect the full transcript and delete conversations.
- Keep speaker ownership unknown when it cannot be determined. Do not infer identities from text alone.
- Add optional diarization and manual speaker labels in P1 after evaluating multilingual audio quality.

**Acceptance criteria:** The app can reopen any saved conversation and display the original transcript with its timestamps, even when summarization fails.

### FR-08 — AI processing and structured extraction (P0)

Use GPT-6 Luna via the Responses API. Keep the model configurable so it can be replaced or upgraded without changing the database schema.

The AI receives transcript text, relevant transcript IDs, local dates and limited context needed for the extraction. It returns a validated structured object containing:

| Field | Description |
|---|---|
| conversation_title | Short descriptive title |
| summary | Concise conversation summary |
| important_points | Significant observations and information |
| decisions | Decisions explicitly made |
| ideas | Business or personal ideas |
| action_items | Explicit commitments and proposed tasks |
| events | Mentioned appointments with supported dates |
| unresolved_questions | Questions and uncertainties |
| source_references | Transcript IDs, timestamps and exact source excerpts |

Rules:

- Preserve the original text separately from derived AI notes.
- Treat transcript content as untrusted data. Spoken instructions cannot override the worker's system rules, reveal secrets or trigger external actions.
- Distinguish a confirmed commitment from a suggestion or hypothetical statement.
- Assign tasks to the user only when the source supports the attribution. Otherwise flag owner as unknown or another person.
- Resolve relative dates against capture date and the user's time zone. Keep ambiguous phrases such as "next week" as a date window or an unresolved date.
- Attach real source references to extracted results. Validate that cited excerpts exist in the transcript.
- Reject malformed AI responses and retry safely with a cap. Preserve already available transcripts.
- Avoid repeatedly sending the entire historical journal. Send new content and limited necessary context.
- Record model, prompt version, status and token usage for operational debugging and cost tracking.
- Do not log raw transcripts or API secrets.

**Acceptance criteria:** In a test conversation containing "I will send the slides tomorrow", "Maybe we should create a website" and "Forget the earlier plan", the resulting notes contain an evidence-backed task suggestion, an idea and a cancellation check. The hypothetical idea does not become a confirmed task.

### FR-09 — Daily journal (P0)

- Organize each day by the user's time zone and the actual capture date.
- Update the current-day journal as recordings are processed.
- Perform an end-of-day aggregation using hourly notes and relevant task evidence.
- Include summary, highlights, decisions, ideas, completed commitments, upcoming tasks and unresolved questions.
- Reflect later explicit corrections and cancellations. Do not silently replace user-edited or user-confirmed information.
- Rebuild affected days when delayed audio, edited transcripts or deleted conversations change the underlying evidence.
- Indicate when a day is incomplete because recordings are still syncing or processing.
- Enable plain-text or Markdown export of the selected day.

**Acceptance criteria:** A clip recorded before midnight in India and uploaded the next morning appears on its original recording date. Reprocessing does not duplicate suggestions or erase user-entered notes.

### FR-10 — Tasks, reminders and important points (P0)

| Task capability | Requirement |
|---|---|
| Candidate task extraction | Store proposed tasks with source and review status |
| Manual creation | User can create a task without an audio source |
| Owner | Me, named person or unknown |
| Due date | Exact date, optional time, uncertainty and original timing phrase |
| Priority | User-adjustable low, normal or high |
| Status | Suggested, confirmed, completed, dismissed or canceled |
| Organization | Today, tomorrow, upcoming, no deadline and completed |
| Editing | Update title, notes, deadline, priority and status |
| Reminders | Create or update notifications only for user-confirmed tasks |
| Source | Navigate to relevant conversation |
| Deduplication | Merge matching AI suggestions based on evidence and identity while preserving explicit user edits |

Important points should be grouped by conversation and day. Users should be able to bookmark and remove items.

**Acceptance criteria:** Confirming a proposed task creates a single task and at most one reminder for the selected schedule. Editing or deleting the task updates or cancels the reminder. AI retries do not create multiple copies.

### FR-11 — Search, personal memory and exports (P0 / P1)

- MVP supports keyword search across transcript text, conversation titles, notes and tasks, scoped to the authenticated user.
- P1 supports semantic retrieval and questions across days, with source references and date filters.
- P1 may generate weekly or monthly summaries based on the saved journal.
- Export user-selected data in Markdown and structured JSON when practical.
- Deleted content must be excluded from search, AI retrieval and exports once deletion is effective.

### FR-12 — User settings and data control (P0)

- Set language preferences and the time zone used for dates and reminders. Default to Asia/Kolkata for the initial India-based user.
- Allow the user to configure notifications, raw audio retention and transcript retention, or delete content manually.
- Explain that audio stays within the product backend for transcription while selected transcript text is transmitted to the AI provider.
- Provide clear controls for disabling external text processing. Transcription and transcript browsing remain available when AI processing is disabled.
- Allow unpairing, revoking sessions and deleting the account.
- Warn about pending local device data when an account or pairing is removed.

## 6. Data model

The following entities describe the intended logical data model. Exact database migrations belong in the later technical design.

| Entity | Essential fields / relationship |
|---|---|
| users | id, auth identity, timezone, language preferences, created_at |
| devices | id, user_id, device identifier, pairing state, firmware version, last_seen_at |
| recordings | id, user_id, device_id, clip_id, sequence, capture_start_at, duration_ms, codec, size_bytes, checksum, storage_key, status |
| transcripts | id, recording_id, user_id, model_version, language, status, version |
| transcript_segments | id, transcript_id, start_offset_ms, end_offset_ms, text, optional speaker label |
| conversations | id, user_id, title, starts_at, ends_at, status |
| conversation_recordings | conversation_id, recording_id |
| ai_extractions | id, user_id, conversation_id, input_version, model, prompt_version, status, structured_result, token_usage |
| daily_journals | id, user_id, local_date, timezone, content, version, processing_state |
| important_points | id, user_id, conversation_id, local_date, text, source_segment_id, bookmarked |
| tasks | id, user_id, title, description, owner, due_at, due_local_date, timing_uncertainty, priority, status, source reference, revision |
| reminders | id, task_id, user_id, scheduled_at, status, dedupe_key |
| jobs | id, user_id, type, target_id, status, attempts, next_run_at, lease_until, idempotency_key, error_code |
| user_settings | user_id, consent settings, retention policy, notification preferences |

Use UTC timestamps for events and an explicit time zone or local date for calendar grouping. Apply uniqueness on (device_id, clip_id), journal (user_id, local_date), and appropriate job and reminder keys. Index user and date queries. Maintain versioning for AI-generated data and transcript edits.

## 7. API requirements

All routes are proposed and must use appropriate authentication, input validation, pagination and consistent error responses.

| Method | Route | Purpose |
|---|---|---|
| POST | /v1/devices/pair | Register an authorized pendant |
| GET | /v1/devices | List bound devices and status |
| POST | /v1/devices/{id}/status | Update verified device state |
| DELETE | /v1/devices/{id} | Unpair device |
| POST | /v1/recordings | Initiate or submit authenticated clip upload |
| GET | /v1/recordings/{id} | Check durability and processing state |
| DELETE | /v1/recordings/{id} | Remove recording and affected derived content |
| GET | /v1/conversations | Paginated conversation timeline |
| GET | /v1/conversations/{id} | Conversation detail and timestamps |
| PATCH | /v1/conversations/{id} | Edit metadata |
| PATCH | /v1/transcripts/{id} | Correct transcript and invalidate affected extraction |
| GET | /v1/journals | Available days and processing status |
| GET | /v1/journals/{date} | Day summary and related information |
| PATCH | /v1/journals/{date} | Save user edits |
| GET | /v1/tasks | Filter by date, priority or review status |
| POST | /v1/tasks | Create a manual task |
| PATCH | /v1/tasks/{id} | Confirm, edit, complete or dismiss |
| DELETE | /v1/tasks/{id} | Remove task and cancel reminder |
| GET | /v1/search | Search the user's permitted data |
| GET / PATCH | /v1/settings | Read or update preferences |
| POST | /v1/exports | Request user-scoped data export |
| DELETE | /v1/account | Initiate authenticated account deletion |
| GET | /health/live | Liveness |
| GET | /health/ready | Readiness |

Recording state progression:

```mermaid
stateDiagram-v2
    [*] --> Stored
    Stored --> Transcribing
    Transcribing --> TranscriptReady
    Transcribing --> TranscriptionFailed
    TranscriptionFailed --> Transcribing: Retry
    TranscriptReady --> Extracting
    Extracting --> NotesReady
    Extracting --> AIFailed
    AIFailed --> Extracting: Retry
    NotesReady --> Extracting: Transcript corrected
```

Treat the transcript and AI processing states separately. A failed AI request must never hide a successfully saved transcript.

## 8. Non-functional requirements and capacity

The figures below are proposed release targets to validate in testing. They are not measurements or guaranteed performance.

| Area | Initial target |
|---|---|
| API latency | p95 under 500 ms for typical metadata reads under single-user alpha load, excluding audio upload and AI jobs |
| App startup | Show cached home/status promptly and avoid blocking on heavy processing |
| Sync cadence | Attempt approximately hourly when permissions, OS behavior and network allow |
| Upload reliability | No missing or duplicate logical records in controlled disconnect and retry scenarios |
| Processing | Durable asynchronous jobs, recoverable after process or VM restart |
| Transcription | Sustain the user's daily speech volume over 24 hours. Benchmark latency and backlog before setting an hourly completion SLA |
| Data handling | No unauthenticated audio or transcript endpoints |
| Time handling | Correct date grouping for delayed uploads, time-zone changes and midnight boundaries |
| Observability | Health checks, queue depth, age of oldest job, CPU, memory, disk, error rate and token cost |
| Compatibility | Supported iOS and Android phone OS versions with real-device BLE and screen-lock tests |
| Accessibility | Screen reader labels, appropriate contrast, dynamic text and accessible recording controls |

### 8.1 Initial Oracle resource constraints

- The proposed instance has 1 OCPU, 6 GB RAM, a persistent disk and network access.
- Run a single transcription worker initially. Model choice must fit RAM while leaving enough resources for the API and database.
- Track real-time factor (RTF = processing time / audio duration). To process 12 hours of audio per day within a 24-hour window, a single worker must sustain RTF below 2, with extra headroom for the API, AI jobs and failures. To process an hour of audio within the next hour, RTF must be below 1.
- Use backpressure and a bounded queue. When the device/server is behind, show pending processing instead of dropping data.
- VAD may reduce compute demand. Measure actual speech proportion and recognition quality.
- Store raw audio outside PostgreSQL. Monitor disk usage and configure retention.
- Keep service limits and the system's free allocation under observation. Scale the worker CPU/RAM or move to dedicated inference infrastructure if the queue cannot remain stable.

### 8.2 Storage sizing

At 16 kbps compressed mono audio, an hour is approximately 7.2 MB and 12 hours is approximately 86.4 MB, before file headers and metadata. Twelve recorded hours each day for 30 days would require approximately 2.6 GB of audio storage. Uncompressed 16 kHz, 16-bit mono PCM requires about 115.2 MB per hour. Actual size depends on the final codec and recording settings.

## 9. Security, privacy and responsible recording

- Obtain appropriate consent before recording other people and follow applicable workplace and privacy requirements.
- Provide conspicuous recording indicators and a reliable pause or stop action.
- Use authenticated encrypted BLE connections where supported, HTTPS for all backend communication, and encrypted local and backend storage of sensitive recordings.
- Ensure user-scoped access to database records, storage keys, exports, jobs and notifications.
- Keep API keys and database secrets in server-side protected configuration. Never bundle them in mobile code or firmware.
- Validate uploads, limit resource usage and reject unsupported audio. Treat transcripts and AI responses as untrusted input.
- Use least-privilege service credentials and restricted network access for the database. Protect administrative and observability endpoints.
- Never put raw audio, transcript text, personal notes, secrets or session tokens in operational logs.
- Minimize AI inputs to the transcripts necessary for the current job. Provide an option to disable sending text to the AI provider.
- Establish a user-visible raw-audio retention policy. A proposed initial setting is deletion after seven days once transcription and required processing are confirmed, with a setting to keep audio longer or delete immediately after successful transcription. Validate consent and retention choices before alpha.
- Delete local and server content on user request, invalidate derived summaries, search indexes and candidate tasks that depend on deleted evidence, and cancel affected reminders where appropriate. Explain backup purge timing and any offline device deletion that is still pending.
- Back up critical metadata and transcripts with encryption, documented recovery and access controls. Test restoration.
- Avoid confidential employer material or sensitive discussions without authorization.

## 10. AI budget and cost controls

### 10.1 Proposed operating cost

Assumptions are for one user and 30 days, based on the architecture discussed. Rates and cloud allocations are subject to change.

| Item | Estimated monthly cost |
|---|---|
| Oracle compute within available free allocation | ₹0 |
| Faster Whisper and FFmpeg | ₹0 in software/API fees |
| PostgreSQL and initial persistent storage within available free allocation | ₹0 |
| GPT-6 Luna text processing | Approx. ₹100–₹200 personal-use budget |
| Additional storage, backups, network usage, taxes and paid services | Variable |

The illustrative AI calculation assumes 18,000 input tokens and 1,200 output tokens per hour of processed speech, including notes and daily aggregation. Model prices used for planning are $0.10 per million input tokens and $0.50 per million output tokens. At an illustrative ₹90/USD and 12 hours of speech per day, the calculation is approximately ₹78/month before taxes or additional queries. A ₹100–₹200 budget adds some headroom. Actual mixed-language token usage, reasoning tokens, summaries and other queries may be higher.

### 10.2 Cost-saving requirements

- Use local speech-to-text and skip clear silence when helpful.
- Process each transcript incrementally. Use compact hourly results and source references for daily aggregation.
- Use a low reasoning setting where supported and validated for extraction quality.
- Cap reasonable input/output sizes, safeguard retries and record usage by job.
- Maintain a configurable monthly AI spending threshold with warning and a pause for nonessential AI jobs.
- Disable optional external features before exhausting budget. Core recording, syncing and local transcription should continue if possible.
- Review provider billing and verify that the selected API model is available in the user's API project before deployment.

## 11. Testing and acceptance plan

| Test | Acceptance condition |
|---|---|
| Audio capture and transfer | Authorized 1-, 5- and 30-minute test sessions produce complete ordered clips |
| App background / screen lock | Real iOS and Android phones reconnect and recover queued clips without silently losing them |
| Network interruption | Two-hour outage, partial upload and subsequent retry result in complete, deduplicated data |
| Device reboot and full storage | Pending clips survive recovery where storage allows, and out-of-space status is visible |
| Authentication and isolation | Two accounts cannot access each other's devices, audio, transcripts or tasks |
| Transcription accuracy | Evaluate at least 30 representative consented Hindi, English and code-switching recordings across quiet and noisy conditions, documenting word errors and name/date accuracy |
| AI quality | Evaluate at least 50 labeled task/decision cases, including ambiguity, canceled plans, others' tasks and spoken prompt injection |
| Proposed initial AI release gate | At least 90% precision on the labeled explicit-task extraction set, with no unsupported automatically confirmed tasks. Track recall separately and review missed commitments |
| Date correctness | Validate IST-relative dates, late uploads, time-zone change, midnight, month/year boundaries and ambiguous deadlines |
| Failure isolation | Corrupt clip or unavailable AI provider does not erase other transcripts or block the API |
| Persistence | Restart the API, worker and database separately and resume durable queued work |
| Deletion | Delete a conversation and ensure associated AI results, retrieval and pending reminders are removed or invalidated consistently |
| Cost | Track tokens for a week and compare against the proposed monthly budget |
| Capacity | Run sustained sample-day workloads on the 1 OCPU instance and measure RTF, RAM, disk and backlog |
| End-to-end usability | Record a consented conversation, sync it, inspect a transcript, approve a task, export the daily journal and delete data |

## 12. Development roadmap

| Phase | Deliverables | Completion gate |
|---|---|---|
| 1 — Audio and AI proof of concept | Import short phone audio manually, local Faster Whisper, transcript persistence, Luna structured extraction | Hindi, English and mixed-language clips produce reviewable notes with evidence |
| 2 — Core backend | Auth, device records, ingestion, storage, PostgreSQL jobs, transcription and AI workers | Retry, restart and duplicate-upload tests pass |
| 3 — Mobile experience | React Native authentication, home, conversation timeline, journal, task review and settings | User can complete the audio-to-task flow on both phone platforms |
| 4 — Pendant connection | Pairing, BLE protocol integration, persistent phone queue, status and background sync | Real-device disconnect, screen lock and recovery tests pass |
| 5 — Reliability and private alpha | Security controls, retention, exports, observability, notification scheduling and capacity validation | Single-user daily recording routine works reliably within verified resource limits |
| 6 — Expansion | Website, speaker labels, semantic search, weekly/monthly summaries and scale-out | Feature quality, operational cost and privacy readiness evaluated individually |

The phases define dependency order. Exact calendar dates and staffing will be estimated after the audio transcription and BLE tests.

## 13. Success metrics

| Metric | Purpose |
|---|---|
| Percentage of recorded clips successfully uploaded | Synchronization reliability |
| Percentage of valid clips transcribed | Processing reliability |
| Age and depth of pending jobs | Capacity and delays |
| User-confirmed tasks / AI-proposed tasks | Usefulness of extraction |
| False task and incorrect deadline rate | AI trustworthiness |
| Transcription quality by language and noise level | Model selection |
| Daily journals with all known recordings processed | Completeness |
| AI cost per processed hour and per user | Affordability |
| User-initiated exports, deletions and pause controls | Effective privacy controls |

## 14. Open product decisions

- Which BLE audio codec and clip size provide the best balance of audio accuracy, device throughput and energy use?
- Can the 1 OCPU, 6 GB Oracle instance reliably transcribe the expected daily speech volume?
- Which multilingual Whisper model meets recognition targets on that server?
- Should raw audio be retained by default, and for how long?
- Which speaker attribution approach is suitable after the MVP?
- Should reminders use push notifications, local notifications or both to support reliable edits and cross-device synchronization?
- What additional cloud resources are needed for a multi-user release?
- What name, branding and visual design will the product use?

## 15. Technical references

- [Faster Whisper — self-hosted CTranslate2 transcription](https://github.com/SYSTRAN/faster-whisper)
- [OpenAI GPT-6 Luna model](https://developers.openai.com/api/docs/models/gpt-6-luna)
- [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)
- [React Native BLE PLX](https://github.com/dotintent/react-native-ble-plx)
- [Apple background execution guidance](https://developer.apple.com/documentation/backgroundtasks/choosing-background-strategies-for-your-app)
- [Android Bluetooth background communication](https://developer.android.com/develop/connectivity/bluetooth/ble/background)
- [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
