# CPU speech worker

## Prepare and verify

Use the pinned Python 3.13.9 environment in [development](../DEVELOPMENT.md). Keep the private recording volume separate from the public model cache. Stage public weights on a connected preparation host with curl over HTTPS. Run from the repository root.

```sh
make weights MODEL=tiny
make weights MODEL=base
```

Only the selected model is required for startup. The benchmark requires both. Allow about 230 MB combined plus staging space. [The manifest](../../worker/weights.py) pins each revision and the SHA-256 of the binary, tokenizer, vocabulary and config. Verified files are reused. Missing or invalid downloads never replace a file before digest verification. Transfer the verified `models/tiny` or `models/base` directory intact to an offline host. Keep it readable by UID 10001 and writable only by operators. Docker mounts `./models` at `/models` read-only. Weights stay out of images, Git, Graphify and recording backups.

| Setting | Default | Behavior |
|---|---|---|
| WHISPER_MODEL | tiny | Multilingual tiny or base |
| WHISPER_COMPUTE_TYPE | auto | Prefer CPU int8, otherwise float32. Explicit unsupported modes fail closed |
| WHISPER_CPU_THREADS | 1 | Integer 1–4. Keep 1 for the small VM |
| WHISPER_VAD | false | true adds a conservative local Silero check for very quiet audio |
| WHISPER_DEVICE and WORKER_CONCURRENCY | cpu and 1 | Fixed. Run one replica |
| WHISPER_MODEL_DIR and RECORDINGS_DIR | models and recordings at repository root | Native overrides. Compose fixes /models and /recordings |

Set Compose choices in the root development `.env` or in the protected production env file. Apply with `make start` locally. The worker uses a single Psycopg connection using PGHOST, PGDATABASE, PGUSER and PGPASSWORD. For native execution export the settings in the worker environment with only the restricted login, then run `.venv/bin/python worker/worker.py`. Native Python does not load the API env file. Without PGHOST the process idles. Do not pass API credentials or external provider keys to this service.

## Observe

Use `make status` and `docker compose -f compose.yaml -f compose.dev.yaml logs --tail=20 worker`. Confirm `queue_ready`, one registered handler and the intended model revision, runtime and precision. API readiness alone cannot certify transcription. For a real disposable check, use [the speech smoke test](../TESTING.md#speech-benchmark). Operators can check aggregate queue health in a private SQL session without selecting content.

```sql
SELECT type, status, count(*), max(now() - created_at) AS oldest
FROM jobs WHERE status IN ('queued','running','failed') GROUP BY type,status;
```

| Symptom | Action |
|---|---|
| model_unavailable | Check cache permissions, integrity, wheel architecture, memory and CPU capability. Repeat the weights command on the preparation host. With no usable model the worker recovers leases but claims nothing and retries loading after 30 seconds |
| queue_connection_error | Confirm private DNS, worker role, migration 006 and connection limits. The process reconnects without reloading the model |
| handler_error or lease_expired | Check mount availability, DB locks, OOM events and CPU. Retry after remediation. Expired claims recover automatically with bounded backoff |
| corrupt_audio, unsupported_audio, too_short, invalid_storage_key or unsupported_source | Inspect metadata and storage integrity locally. Restore only an exact, verified copy. Never rename untrusted files into the volume. An owner may retry a terminal job once after integrity checks |
| blank, incomplete or low_quality | Preserve evidence for local review. Do not automatically summarize uncertain speech. Check sample format, language, noise and quiet-voice behavior on permitted fixtures |
| Extraction queue grows | Phase 4 schedules eligible work only. Keep outbound processing disabled until separate consent, quality, cost and evidence checks pass |

Stop with SIGTERM. The process releases active work for retry, stops polling and observes cancellation between segments. Native inference can continue until a decoder call returns. Compose grants 45 seconds before forced termination. A crash leaves an expiring lease and never commits half a transcript. To roll back, stop the consumer, restore the previous verified image and matching cache and keep additive columns. Replacing a model affects future jobs only. Never reset a queue, replay a revoked claim or remove a volume as a recovery shortcut.
