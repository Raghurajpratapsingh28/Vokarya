# Troubleshooting

- If Compose reports a missing socket, verify `docker context show` and `docker info`. Start the selected engine. On Docker Desktop startup failure, inspect diagnostics for the tray or virtualization error. Avoid factory reset or volume pruning. `make compose-check` runs without an engine.
- If a port is occupied, change `API_PORT` in the local env file and rerun `make start`. Keep the development binding on loopback.
- For startup validation errors, compare required variable names with the template without printing values. `make setup` preserves an existing file. A new password requires a coordinated database password change on an initialized volume.
- For `Invalid DATABASE_URL`, check for a stale exported variable, blank file entry, unescaped credentials or a schema other than `public`. The private hostname `db` requires Compose. Use a reachable direct host for native Prisma commands and confirm [migration permissions](../DATABASE.md#migration-safety).
- If native types or modules fail, verify `node -v` against `.nvmrc` and install locked dependencies with `make setup`. Never share a host dependency tree with the Linux image.
- If readiness stays unavailable, check `make status` and `docker compose -f compose.yaml -f compose.dev.yaml logs --tail=30 migrate` locally. Redact any sensitive output before sharing. Confirm the private DNS name `db` resolves inside the API network.
- An idle worker is expected. A 401 on protected routes requires a verified session. A 503 on OTP delivery requires a configured SMTP relay. Run `make setup` to generate the Prisma client and missing auth secret after upgrading from the scaffold. See [progress](../PROGRESS.md).
