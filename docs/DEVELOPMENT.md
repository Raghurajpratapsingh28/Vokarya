# Development

Use Node 22.24.0 (`nvm install` then `nvm use`), npm 10, Python 3.13.9, Make, OpenSSL, Docker and Compose v2. Use an isolated environment for Python tools.

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r worker/requirements-dev.txt
make setup
make check
make integration
make start
make smoke
```

`make setup` generates an ignored local env file if absent, appends a missing AUTH_SECRET to a legacy local file, runs locked npm installation with lifecycle scripts disabled and generates Prisma Client. Install the native PostgreSQL tools listed in [testing](TESTING.md) for integration and model introspection. The harness creates its own database. No running PostgreSQL service is needed. Python runtime uses only the standard library. Both Dockerfiles have development and production targets. The API dev target watches TypeScript. Restart the worker after changing its mounted file. Rebuild on contract or dependency changes.

| Command | Scope |
|---|---|
| `make format` | Apply Biome and Ruff formatting |
| `make format-check lint typecheck test build` | Run host checks without Docker |
| `make compose-check` | Render dev and production with ephemeral substitutions |
| `make check` | All checks above, without applying formatting |
| `make start` / `make status` / `make stop` | Local Compose lifecycle, no volume deletion |
| `make models` | Introspect the disposable migrated database into Prisma and generate the client |
| `make contracts` | Regenerate OpenAPI and TypeScript declarations |
| `make integration` | Test clean and legacy migrations, Prisma drift, auth and owner isolation |
| `make seed` | Insert two synthetic local accounts into the development Compose database without sessions |
| `make migrate` | Apply ordered migrations, also run on startup |
| `make smoke` | Loopback HTTP assertions |
| `make backup` / `make restore FILE=...` | Local database drill in a new database |
| `make deploy` | Production configuration preflight only. Remote deployment is future work. |

The Compose project supplies `HOST=0.0.0.0` and `PGHOST=db` internally. The API defaults to loopback, port 3000 and PostgreSQL 5432. Set `API_PORT` for the development host mapping. The database is named `pendant`. For native testing with an isolated, migrated database, pass `API_DB_PASSWORD`, `AUTH_SECRET`, optional SMTP settings and any host overrides to `npm start` after building. Run `python3 worker/worker.py` for the idle process. The test mail adapter is injected only by the integration harness. Sign-in through the HTTP server needs a configured SMTP relay. Without it the API returns 503 for OTP requests. To work locally without a relay, use the synthetic test flows in `api/integration/security.test.ts`. Never expose the mailbox over HTTP.

## Graphify navigation and regeneration

Use `graphify query "readiness"` or `graphify explain "registerHealth"` from the root. Verify inferred edges in source. The graph is a navigation aid. Its source paths are relative to this repository.

Use the installed Graphify Codex skill with `graphifyy==0.4.13`. To install on a clean machine use `pipx install graphifyy==0.4.13` and `graphify install --platform codex`. Review `scripts/graph_stage.py` and every listed input for sensitive data. Extend the explicit list for new safe files. The original owner-bearing PRD stays outside the corpus. The reviewed PRD reference is included. No secrets, env files, recordings, transcripts, database contents, dependencies, build outputs or caches belong there.

1. Run `python3 scripts/graph_stage.py` from the root. This creates a fresh private staging directory and prints its path. It copies only reviewed regular files, preserving relative paths.
2. In that directory run the installed `/graphify .` skill with local AST extraction and Codex semantic extraction on the safe staged files only. Keep its working files there. Do not use an external indexing API, URL ingestion, remote export or whole-repository watch hook. CLI `graphify update` alone only updates code.
3. Inspect the staged report, JSON paths and HTML. Copy only `GRAPH_REPORT.md`, `graph.json` and `graph.html` from the staging output into the root `graphify-out/`. Validate with `graphify query "readiness"`. Keep caches and temporary paths out of the checkout. If the skill is unavailable, document the blocker and retain the [Mermaid diagrams](ARCHITECTURE.md).

The installed HTML exporter references a remote script. For offline use, install `vis-network@9.1.9` with `npm install --prefix "$TEMP_DIR" --ignore-scripts --save-exact vis-network@9.1.9` in a fresh temporary directory. Replace only the viewer's unpkg script tag with an inline script containing the package's MIT license in a comment and `standalone/umd/vis-network.min.js` without its source map directive. Check for remote script tags before opening. Preserve the generated graph data.
