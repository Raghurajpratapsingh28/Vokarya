# Verification

Install the [development requirements](DEVELOPMENT.md). Run `make setup` then `make check` for Biome, Ruff, shell syntax, strict TypeScript, Node and Python unit tests, both builds, Compose config rendering, Prisma validation and generated OpenAPI and TypeScript drift. Run `make integration` separately. Both checks are included in CI.

## Disposable PostgreSQL

Install native PostgreSQL binaries on PATH, including `initdb`, `pg_ctl`, `createdb` and `psql`. Run as an ordinary user. The harness in `scripts/integration.py` creates a mode-private temporary cluster, uses only its own Unix socket, replaces inherited database URLs, migration credentials, PG and mail configuration and removes the cluster on exit. It needs local shared memory. Do not point tests at existing customer data.

- Run all migrations twice, check constraints and permissions with rollback-only `db/test.sql`, seed synthetic identities twice and check Prisma drift.
- Exercise OTP creation, keyed storage, expiry, attempt caps, cooldowns, hourly delivery quotas, concurrent replay, verified sign-in and signed session validation through Better Auth. A test-only memory transport receives synthetic mail. No external services are called. Test refresh, expiry, revocation and sign-out.
- Test authorization on every protected operation from the generated API registry. Verify two-user scope for device status, reads, pairing, unpair, exports, sessions, settings and deletion. Test invalid body and query fields, CORS, server-generated IDs, spoofed forwarding headers and throttling.
- Generate ephemeral Ed25519 keys in memory. Check invalid and expired proofs, replay, approval, revoked bindings, stale challenges across release and safe transfer. Run the actual HTTP smoke script on a temporary loopback listener. Reject sensitive markers in captured test output.
- In a second database load the URL solely from a temporary `.env`, run only 001, insert an unrelated historical job, then apply the full set twice. Check that the row survived and new invalid foreign keys fail. Deliberately modify a temporary SQL copy and confirm the ledger rejects it.

## Recording smoke and queue recovery

Run `make smoke-recording` from the project root for the focused HTTP workflow. A private cluster and temporary volume isolate the test from the running development stack. The test signs in with the injected test mailbox, provisions a synthetic paired binding, records acknowledgment and sends in-memory silence fixtures. It checks the digest on disk and a single matching queued job. The fixture builder in `api/integration/recordings.ts` covers PCM and μ-law through the five-minute limit. The suite tests owner isolation, a dropped HTTP request, concurrent retries, conflicting metadata, midnight and delayed captures, invalid bytes, size and quota enforcement, paths, interrupted writes and deletion.

`make integration` also exercises the Python queue via Psycopg. The recording tests force a real PostgreSQL enqueue failure after rename on the disposable cluster, reconstruct the volume adapter and run recovery. Queue tests race two connections, reject expired and superseded tokens, verify backoff and attempt limits, reconnect, roll back a result transaction, cancel on consent withdrawal and check shutdown. Local SQL fixture writes are limited to the disposable cluster.

## Container checks

Run `make start`, `make status`, `make smoke` and `make migrate` twice. Check that migration exited zero and the worker reports `queue_ready` with one handler after cache staging. On a disposable stack, stop `db` with `docker compose -f compose.yaml -f compose.dev.yaml stop db`. Expect live 200 and ready 503. Use `start db` in the same command and retry smoke without an API restart. Follow the [backup drill](runbooks/backup-restore.md), then `make stop`. Validate TLS, production image and SMTP delivery separately in authorized environments.

## Remaining release gates

Verify provisioning and real BLE gesture policy, on-device codec compatibility, CPU throughput, encrypted restore and deletion from devices and backup media on the release infrastructure. Benchmark at least 30 consented Hindi, English and mixed clips for quality, memory, silence and processing-time ratio on ARM64. Verify no audio egress. For AI, require explicit opt-in, budget controls and evidence checks against at least 50 labeled cases including prompt injection, ambiguous dates, corrections and cancellations. See PRD section 11.

## Speech benchmark

`make check` uses mocked recognition and tests real bounded PCM and μ-law decoding, missing weights, input validation, CPU capability selection, quality, offsets and cancellation. `make integration` uses mocked model output with real storage, restricted SQL, lease and version races, transactional rollback, reclaims, consent, soft deletion, delayed bridges, source isolation and extraction deduplication. Neither command downloads a model or tests speech accuracy.

For real inference use the [worker setup](runbooks/worker.md). Provide a private file or a directory containing only 1–10 approved canonical [v1 WAVs](API.md#recordings). Keep optional UTF-8 references in equally private same-stem `.txt` files outside the checkout. Use clips with clear speech for smoke. Do not use customer data, upload samples to a provider or include audio or reference text in logs or Git.

```sh
make weights MODEL=tiny
make weights MODEL=base
make smoke-transcription SAMPLE=/private/english.wav
make smoke-transcription WHISPER_MODEL=base SAMPLE=/private/english.wav
make benchmark SAMPLE=/private/permitted-clips
```

Both paths upload locally via authenticated loopback HTTP to temporary storage and a disposable socket-only PostgreSQL cluster. Smoke launches the actual worker process as the restricted database user, requires ready speech, checks absolute timestamps, quality metadata and conversation evidence, verifies no extraction without opt-in and sends SIGTERM. Benchmark runs each model in a fresh Python process with a fresh queue. It times claim through durable commit, including decode and complete consumption of the inference generator. Load time is reported separately. CPU is process time divided by elapsed time, and peak RSS covers the entire Python process. Queue counts are before and after the test workload. Keep the system otherwise idle for capacity measurements.

RTF equals processing seconds divided by original recorded seconds. At 12 recorded hours per day a single continuous worker requires RTF below 2 with additional safety margin. Clearing an hour of audio each hour requires below 1. Load, contention, retries, temperature, backlog spikes and data-dependent decoding matter. Recheck under realistic concurrent API load on the target VM, measuring sustained backlog, effective CPU limits, peak RSS, segment alignment and language retention. Review the [worker runbook](runbooks/worker.md) for live backlog monitoring.

WER uses case-folded NFC text, punctuation mapped to spaces, whitespace tokenization and total word edit distance divided by reference words for clips with references. It can exceed 100% due to insertions. Script differences and spelling variants count as errors. Missing references yield null if none are present. Language labels describe initial detection. A ready flag is a heuristic and cannot substitute for human review.

### Local fixture provenance

- English used the first three validation utterances 1272-128104-0000 through 0002 from the [LibriSpeech subset at revision 5be9148](https://huggingface.co/datasets/hf-internal-testing/librispeech_asr_dummy/tree/5be91486e11a2d616f4ec5db8d3fd248585ac07a), [LibriSpeech by Panayotov et al.](https://www.openslr.org/12), CC BY 4.0.
- Hindi used the first three audio entries in the [Google FLEURS](https://huggingface.co/datasets/google/fleurs) hi_in test archive, in order, stems 10011266027513218401, 10014385262415025488 and 10015817292782645020, labels from column four of test.tsv. FLEURS by Conneau et al., CC BY 4.0.
- Both sources use [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Decode locally to mono 16 kHz signed little-endian PCM using FFmpeg, pad to the next whole millisecond only if needed and wrap with Python wave using one channel and two-byte samples. For the switching stress test concatenate the raw sample arrays and references in Hindi 1, English 1, Hindi 2, English 2, Hindi 3, English 3 order before wrapping. This edit switches between read recordings. Natural code-switching, pendant noise, long sessions and speaker overlap remain untested.

### Observations on 25 December 2026

Native macOS ARM64, INT8, one thread, VAD off. Single runs on a shared development machine with warm local files. Docker Desktop and other checks shared the host during parts of verification. Results are illustrative only.

| Set | Model | Audio s | Load s | Work s | RTF | CPU s | CPU % | Peak MiB | Queue | Ready | WER |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|
| English | Tiny | 23.155 | 0.314 | 2.193 | 0.0947 | 2.093 | 95.4 | 322.8 | 3 → 0 | 3 | 10.00% |
| English | Base | 23.155 | 0.305 | 3.901 | 0.1685 | 3.852 | 98.7 | 528.7 | 3 → 0 | 3 | 8.33% |
| Hindi | Tiny | 37.92 | 0.21 | 2.361 | 0.0623 | 2.227 | 94.3 | 384.0 | 3 → 0 | 0 | 100.00% |
| Hindi | Base | 37.92 | 0.314 | 5.144 | 0.1357 | 4.898 | 95.2 | 442.3 | 3 → 0 | 0 | 103.23% |
| Alternating | Tiny | 61.075 | 0.239 | 4.126 | 0.0676 | 3.728 | 90.4 | 366.5 | 1 → 0 | 1 | 80.39% |
| Alternating | Base | 61.075 | 0.646 | 4.308 | 0.0705 | 4.226 | 98.1 | 434.4 | 1 → 0 | 0 | 77.12% |

Both models detected English on all three English clips. Base made five word edits and Tiny made six on 60 reference words. Both detected Hindi on all three Hindi clips but produced no Devanagari letters. All six results were flagged low quality. The 93 reference words yielded 93 edits for Tiny and 96 for Base. The 153-word alternating test had high error rates even when a result cleared the heuristic. These results block unattended reliance on Hindi and mixed-language output. Expand evaluation with human review before selecting a rollout model.

Both models also ran on a licensed English sample in a read-only Linux ARM64 container with Docker networking disabled, 0.70 CPU and 3 GiB memory. These tests establish local execution and file compatibility. They do not establish Oracle throughput or quality. No Oracle host or external speech API was used.

## AI contract, integration and evaluation

Run `make eval-ai` from the root. The deterministic adapter replays 60 labeled synthetic examples from `worker/tests/ai_cases.py`. Cases include Hindi-English text, promises, named actors, suggestions, ambiguous timing, rejected ideas, decisions, cancellations, corrections and injection. Unit tests also use the real SDK with an in-memory HTTP transport to inspect the Responses payload, strict schema, usage parsing, disabled redirects, 429, 503 and credentials rejection. They exercise malformed output, unsupported quotes, actor and timing mismatches, midnight, daylight saving ambiguity and timezone changes. No provider calls occur.

`make integration` checks every authenticated operation, owner isolation, immutable edits and API availability. Python exercises real PostgreSQL with injected synthetic replies for incremental processing, late and repeated clips, corrections, cancelled and confirmed tasks, edited journals, day boundaries, budget holds, retry delays, expiry, opt-out and deletion during a request. Only the provider is mocked in the text-worker database tests.

The evaluator counts a true positive when the explicit commitment matches the normalized core action, actor and original timing label. Additional or wrong commitments count as false positives. Missing expected commitments count as false negatives. Precision is TP/(TP+FP), recall is TP/(TP+FN). Undefined precision is null. The decision score compares presence per example. Separate counters cover unsupported evidence, malformed results and provider failures. An unsupported result is rejected before scoring accepted candidates. Check all counters. The gate is at least 90% real explicit-task precision, separately reported recall, evidence review and no unsupported automatically confirmed tasks. Automatic confirmation is unavailable by design.

Use [the opt-in live procedure](runbooks/ai.md#opt-in-live-synthetic-evaluation) only with approval. A perfect replay is a harness consistency check. No live accuracy result has been established.

## Companion acceptance

Run `make contracts`, `make check`, `make integration`, `make smoke-recording` and `make eval-ai`. The standard integration command is part of CI. It creates a private temporary PostgreSQL instance. `api/integration/contracts.ts` validates serialized success responses for all 61 OpenAPI operations using Ajv and checks for missing paths. Coverage is by operation. Status branches and input combinations are sampled. A separate registry test requires authentication on every protected operation.

`api/integration/companion.ts` authenticates two synthetic users, uploads bounded WAV fixtures and launches `worker/tests/companion.py` over the temporary private socket. The actual decoder, restricted PostgreSQL queue, publication, evidence validator, journal projection, tasks and API run. Only speech inference and provider responses use deterministic inputs. The notification adapter records IDs in process. Exercise duplicate delivery, deadline filters, DST gaps and folds, source edits, confirmation, dismissal, rescheduling, preference changes, exports, search, multi-clip deletion, unavailable storage, independent retention and final erasure. Other suites force stale publication after deletion, correction or consent withdrawal.

### Real model path

1. Run the licensed [speech benchmark smoke](#speech-benchmark) with private sample paths and both caches. This path disables external extraction.
2. With explicit authorization, approved synthetic data, credentials and a separate spending cap, use the [live evaluation procedure](runbooks/ai.md#opt-in-live-synthetic-evaluation). Keep private transcripts outside that evaluation.
3. For an authorized combined smoke use an isolated operator-controlled stack with a verified mail relay, provisioned test binding, permitted nonpersonal speech and approved data handling. Start with no backlog. Follow [text worker enablement](runbooks/ai.md#enabling-real-workloads). Enable the synthetic account's recording acknowledgment and AI opt-in and use the [HTTP workflow](API.md#companion-workflows). Verify timestamps, exact evidence and owner, choose a task explicitly, inspect its inbox notification with the relay disabled, download the selected day, delete the conversation and poll the receipt. Verify the private files and evidence disappear. Disable outbound processing again. No combined live result has been measured.

## Release drills

Run in a clean review checkout with the [verification tools](DEVELOPMENT.md#release-verification) on PATH. Use a disposable database, authenticated synthetic users and an isolated Docker project. Never bind a test namespace to the real service, an existing database URL or a personal recording directory. Keep the mail and AI switches off. Use the archived [matrix](P0.md) to review client dependencies.

```bash
make contracts check integration smoke-recording eval-ai scan
make drill
export HF_HUB_OFFLINE=1 OPENBLAS_NUM_THREADS=1
read -r -p 'Private directory with permitted v1 WAV files > ' SAMPLE
export SAMPLE
make soak MODEL=tiny SOAK_SECONDS=120
make benchmark
read -r -p 'One permitted spoken clip > ' CLIP
make smoke-transcription SAMPLE="$CLIP"
```

The release tests inject failures at build, backup, migration and HTTPS promotion. The Docker drill needs a Linux ARM64 Docker engine, staged Tiny, local GnuPG and Compose. It creates its own project, one loopback TLS mapping, temporary CA and GPG identity and synthetic settings. It verifies the actual model load, FFmpeg μ-law decoder via PyAV, non-root services, repeated migration, two seeded accounts, encrypted dump into a separate database, SQL checks, transactional migration failure, missing build input, forced speech exit, restarts, a failed API replacement, image-based recovery and HTTPS. It does not fetch a deployment commit. On exit it brings down the test project, preserving named volumes. Allow room for each run and review their lifecycle. Do not prune a host to run the drill.

The soak uploads one to ten approved clips twice through the test harness, runs real speech and rotates authenticated reads across six endpoints over loopback for at least the requested duration. The default is 120 seconds, with a 60–3600 second range. Reads are spaced by about 1.15 seconds. This models light single-client use with a burst of queued work. Extend it with distinct permitted hours and real delayed batches during staging. The PostgreSQL socket, recordings and database are disposable. Only numerical summaries belong in reports. Never place inputs or transcript sidecars under a tracked path.

### Local release measurements on 25 December 2026

Native macOS ARM64, local PostgreSQL 14.17, Python 3.13.9, CTranslate2 4.9.5, Faster Whisper 1.2.1, one CPU thread, INT8, VAD off, verified offline models. Used the [seven permitted speech samples](#local-fixture-provenance). The concatenated sample is synthetic switching between readings. There were 306 reference words across the seven files.

| Work | Recorded seconds | Processing seconds | RTF | Process CPU | Peak worker RSS | Queue | Ready | WER |
|---|---:|---:|---:|---:|---:|---|---:|---:|
| Tiny during API soak | 244.30 | 20.111 | 0.0823 | 82.4% | 308.1 MiB | 14 → 0 | 8/14 | 72.55% |
| Tiny alone | 122.15 | 7.995 | 0.0655 | 94.0% | 354.3 MiB | 7 → 0 | 4/7 | 72.55% |
| Base alone | 122.15 | 19.572 | 0.1602 | 77.2% | 408.1 MiB | 7 → 0 | 3/7 | 71.57% |

Over 121 seconds, 105 authorized reads produced zero errors, p95 186 ms and maximum 290 ms. The sampled process tree including test Node, speech and PostgreSQL peaked at a summed RSS of 431 MiB and CPU of 102% of one logical core. Summed RSS can double count shared pages. Process sampling can miss spikes. The API used up to 1 of 3 connections. Database size grew 286,720 bytes. Declared stored audio totaled 7,818,216 bytes. Backlog peaked at 14. The second minute mostly measures post-drain activity. A separate single-clip authenticated Tiny smoke committed timed speech.

The host, sample, language balance and concurrency differ from the intended VM. The accuracy observations block a multilingual release claim. Review false silence, low-quality outcomes and Hindi and mixed speech against human references. Test at least 30 representative permitted clips including real microphone noise and natural switching. Measure end-to-end latency, full-stack RSS, CPU throttling, peak connections, free bytes and inodes, retention, provider outages and queue growth through a full recording day. Check RTF below 1 for hourly drain and below 2 with margin for a 12-hour day. Repeat backup recovery, restart, disk pressure and rollout while loaded before claiming an SLA.
