# Failure response

| Signal | Action | Recovery gate |
|---|---|---|
| Migrator exits nonzero | Stop rollout. Check checksum history and login configuration. Restore original SQL if drifted. | `make migrate` twice and check ledger |
| Readiness 503 | Keep API alive. Check DB health, available connections and grants. | `make smoke` passes |
| Disk low | Stop new writes before exhaustion. Check encrypted backups and disk consumers. Never delete the only audio copy. | Free capacity and verify database reads |
| Worker restarts | Inspect exit code, CPU settings and OOM events. Check database connectivity and the worker login. | Stable process with `queue_ready` |
| Suspected secret leak | Disable affected access, revoke and rotate credentials, review redacted evidence. | Recheck authorization and logs |

Review the pending count and the oldest job age. After four automatic attempts a failed transcription allows one owner-initiated retry cycle. For provider outages keep transcripts available and follow the [text worker runbook](ai.md). Never replay a cancelled job or submit private input to a different provider as a workaround.

## Recover an interrupted upload

Repeat initiation with the same metadata. The client retains the source and resumes at the returned offset. A committed offset can lag the file after a failed write transaction. The next chunk truncates an uncommitted tail. A missing or short partial restarts at zero on initiation. The API rechecks a renamed file and commits its job on retry. Startup and minute maintenance scan up to 32 eligible reservations at a time, revisiting full uploads after one minute and expiring abandoned partials after 24 hours. A deletion immediately hides the recording and cancels work. Cleanup unlinks both paths before marking the storage purged. A failed cleanup stays eligible.

If a committed clip fails verification, preserve evidence privately, check the mount and restore verified bytes from the encrypted backup. Retry status before releasing the phone copy. Never mark a job complete by hand. If the database is unavailable keep the matching volume snapshot until the ledger and recording rows have been restored.

For an overdue alert, stale grant or uncompleted removal, use [companion recovery](companion.md). Keep the dirty-day guard in place during journal recovery. A 409 recomputing response is preferable to redisplaying invalidated evidence.

## Production gate

Use [rollback](rollback.md) for any failed release. The table's Make smoke and migration commands are for development. For production use the managed driver, inspect the ledger from the private database and use `make observe`. A failed image or vulnerability gate blocks activation. Keep the last verified release and resolve the first error. A post-migration failure can leave a pending release. Never run an old migrator to repair it. If disk pressure persists, suspend uploads, preserve existing data and expand storage or clear only reviewed expendable files. Do not prune Docker globally.
