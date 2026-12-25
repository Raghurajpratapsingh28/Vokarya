# Startup

From the root, run `make setup check`. Check that `docker info` can reach the engine. Use `make start`, then `make status` and `make smoke`. Expect a healthy database, a completed migrator, a healthy API and a running lease recovery worker. Logs should contain `queue_ready` with zero handlers and API `ingestion_metrics`. The one-shot migrator can exit successfully without causing an outage.

Use `make stop` to preserve named volumes. Rebuild with `make start` after dependency changes. If migration failed, inspect the [failure guide](failures.md) before retrying. Production has a separate [preflight](../DEPLOYMENT.md).
