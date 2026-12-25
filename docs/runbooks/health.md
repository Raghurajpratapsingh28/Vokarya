# Health checks

Run `make status` and `make smoke`. For diagnosis use `curl -i http://127.0.0.1:3000/health/live` and `curl -i http://127.0.0.1:3000/health/ready`, substituting the configured port.

Both checks should return 200. If liveness works but readiness returns 503, inspect PostgreSQL health, migration exit code and role configuration. If liveness fails, check API startup and the port binding. Caddy exposes liveness and v1. Readiness stays private. Check readiness through the API container health state. Worker process status is separate. The worker renews active leases every 20 seconds. See [speech operations](worker.md).

## Upload and queue health

Inspect `ingestion_metrics` in the API log at startup and every minute. `pending` counts queued jobs including future retries. `oldest_seconds` measures age since original enqueue. `failed` counts terminal failures, `uploadErrors` counts failed recording writes and abort events since process start, and `cleanupFailures` counts failed reservations in the latest pass. `usedBytes` and `availableBytes` describe the mounted filesystem. Investigate persistent failures, lost metric pulses and dwindling capacity. Verify one handler in `queue_ready`. Inspect backlog by type. Check the [text worker mode](ai.md) before investigating a backlog of opted-in extraction jobs. Persistent growth in due transcription jobs requires investigation.

On a new connection the worker retries PostgreSQL errors every five seconds. Inspect role credentials and verify access to `recover_jobs()` if the error persists. API readiness requires database schema access and a reachable volume. Confirm write permissions separately.

Check delivery backlog, expired grants and overdue purges using the [companion operations guide](companion.md). Readiness checks for the migration 008 recording column. It does not test the optional relay, mobile notifications or backup storage.

## Host sampling

From the operator checkout use `PENDANT_HOME=/srv/pendant make observe`. It reports only the managed project, Docker CPU and memory against caps, free space, database size, connections by role, queue counts by status, retries, expired leases, oldest queued age, monthly UTC token counts, INR charges and open reservations, pending removals and reminder status. The last 500 lines per application service provide request p95, errors, inference RTF p95, latest disk measurements and operational events. Missing values indicate no sample. The log window includes health checks and resets at recreation. Compare actual volume space and free inodes separately.

Inspect a baseline and repeat during an hourly batch. Investigate new 5xx, high 4xx, any growing overdue queue or removal backlog, repeated heartbeat failures, expiring storage, pool saturation or memory approaching limits. Correlate errors with safe UTC service events. A rising age on scheduled future work alone is inconclusive. Check due timestamps. An inference RTF near 1 leaves little margin for hourly arrival. Compare end-to-end drain time on the target before setting an SLA.

Workers are probed every 20 seconds with a 55-second pulse threshold and a 90-second start grace. A failed health check alone does not restart a running container. Investigate connectivity, resource pressure and stuck leases, then restart only the affected service under operator supervision. Check that recovery fences the prior owner before new work commits. The proxy is verified separately via HTTPS.
