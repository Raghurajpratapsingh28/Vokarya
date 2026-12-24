# Failure response

| Signal | Action | Recovery gate |
|---|---|---|
| Migrator exits nonzero | Stop rollout. Check checksum history and login configuration. Restore original SQL if drifted. | `make migrate` twice and check ledger |
| Readiness 503 | Keep API alive. Check DB health, available connections and grants. | `make smoke` passes |
| Disk low | Stop new writes before exhaustion. Check encrypted backups and disk consumers. Never delete the only audio copy. | Free capacity and verify database reads |
| Worker restarts | Inspect exit code, CPU settings and OOM events. The current worker has no claims. | Stable process with `worker_idle` |
| Suspected secret leak | Disable affected access, revoke and rotate credentials, review redacted evidence. | Recheck authorization and logs |

Future queue failures require lease recovery and capped retries. Future AI outages must leave transcripts readable. Never replay a cancelled job or submit private input to a different provider as a workaround.
