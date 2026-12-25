# Health checks

Run `make status` and `make smoke`. For diagnosis use `curl -i http://127.0.0.1:3000/health/live` and `curl -i http://127.0.0.1:3000/health/ready`, substituting the configured port.

Both checks should return 200. If liveness works but readiness returns 503, inspect PostgreSQL health, migration exit code and role configuration. If liveness fails, check API startup and the port binding. Caddy exposes liveness and v1. Readiness stays private. Check readiness through the API container health state. Worker process status is separate. The worker renews active leases every 20 seconds. See [speech operations](worker.md).

## Upload and queue health

Inspect `ingestion_metrics` in the API log at startup and every minute. `pending` counts queued jobs including future retries. `oldest_seconds` measures age since original enqueue. `failed` counts terminal failures, `uploadErrors` counts failed recording writes and abort events since process start, and `cleanupFailures` counts failed reservations in the latest pass. `usedBytes` and `availableBytes` describe the mounted filesystem. Investigate persistent failures, lost metric pulses and dwindling capacity. Verify one handler in `queue_ready`. Inspect backlog by type. Check the [text worker mode](ai.md) before investigating a backlog of opted-in extraction jobs. Persistent growth in due transcription jobs requires investigation.

On a new connection the worker retries PostgreSQL errors every five seconds. Inspect role credentials and verify access to `recover_jobs()` if the error persists. API readiness requires database schema access and a reachable volume. Confirm write permissions separately.

Check delivery backlog, expired grants and overdue purges using the [companion operations guide](companion.md). Readiness checks for the migration 008 recording column. It does not test the optional relay, mobile notifications or backup storage.
