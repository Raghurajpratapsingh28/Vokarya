# Health checks

Run `make status` and `make smoke`. For diagnosis use `curl -i http://127.0.0.1:3000/health/live` and `curl -i http://127.0.0.1:3000/health/ready`, substituting the configured port.

Both checks should return 200. If liveness works but readiness returns 503, inspect PostgreSQL health, migration exit code and role configuration. If liveness fails, check API startup and the port binding. Caddy exposes liveness and v1. Readiness stays private. Check readiness through the API container health state. Worker process status is separate. There is no inference heartbeat yet.
