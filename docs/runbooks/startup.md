# Startup

From the root, run `make setup check`. Use `make weights MODEL=tiny` or stage the selected Base cache as described in the [worker runbook](worker.md). Check that `docker info` can reach the engine. Use `make start`, then `make status` and `make smoke`. Expect a healthy database, a completed migrator, a healthy API and a running CPU transcription worker. Logs should contain `queue_ready` with one handler and API `ingestion_metrics`. Verify the separate [AI process](ai.md) reports `local_journals_only` in the default configuration. The one-shot migrator can exit successfully without causing an outage.

Use `make stop` to preserve named volumes. Rebuild with `make start` after dependency changes. If migration failed, inspect the [failure guide](failures.md) before retrying. Production has a separate [preflight](../DEPLOYMENT.md).

Check that migration 009 applied, the API has a private writable recording mount and the optional notification relay remains off unless explicitly authorized. Verify pending removal and delivery counts according to [companion operations](companion.md).
