# AI Pendant backend

Fastify, TypeScript, Better Auth and Prisma on PostgreSQL. The backend supports verified sessions, pairing, resumable recording uploads on a private volume and a durable job queue. The independent Python worker transcribes locally with multilingual Faster Whisper and stores timestamped conversation evidence. A separate text worker maintains hourly and daily journals. The optional Responses adapter is off by default. The [companion API](docs/API.md#companion-workflows) covers timelines, task review, reminders, search, private exports and deletion. See [P0 coverage and release gates](docs/P0.md). Use synthetic data.

## Run locally

Use Node 22.24.0, Python 3.13, Ruff 0.12.0 and Docker Compose v2. Integration tests run independently with native PostgreSQL server and client tools. See [development](docs/DEVELOPMENT.md).

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r worker/requirements-dev.txt
make setup
make check
make integration
make smoke-recording
make eval-ai
make weights MODEL=tiny
make start
make smoke
make status
make stop
```

See the [speech worker runbook](docs/runbooks/worker.md) for CPU configuration, offline weights and the real smoke test. Stage both models for the [benchmark and accuracy limitations](docs/TESTING.md#speech-benchmark). Local tests found poor Hindi accuracy. Keep unattended AI processing disabled.

See [AI processing](docs/AI.md) and [the AI runbook](docs/runbooks/ai.md) for the disabled-by-default adapter, cost limits, synthetic evaluation and live opt-in. The default development stack works without an OpenAI key.

See the [recording protocol](docs/API.md#recordings) for client retries. `make smoke-recording` exercises the complete upload through queue insertion with temporary storage and PostgreSQL. Setup generates Prisma Client and local credentials. Startup applies SQL migrations. The development API binds to localhost port 3000. Without SMTP, delivery returns 503. `make integration` exercises the real auth and pairing flows with an in-process mailbox, ephemeral hardware keys and a disposable database. Use [the release checklist](docs/RELEASE.md) before any server work. `make preflight` validates host prerequisites. Deployment requires a reviewed revision and explicit confirmation.

## Connect your PostgreSQL database

Set `DATABASE_URL` in the repository root `.env`. The API, Prisma CLI and `make migrate` read the same setting. Keep the generated value for Docker Compose. For an existing database reachable from your machine, use a direct connection URL with percent-encoded credentials, for example

```dotenv
DATABASE_URL=postgresql://USER:ENCODED_PASSWORD@HOST:5432/DATABASE?schema=public
```

Check the target and [migration privileges](docs/DEVELOPMENT.md#database-connection) first. Run `make migrate`, `make build` and `npm start` from the root for a native setup. Keep the file private.

## References

- [Progress](docs/PROGRESS.md), [agent instructions](AGENTS.md), [PRD](docs/PRD.md)
- [API and pairing](docs/API.md), [OpenAPI](contracts/openapi.json), [TypeScript client types](contracts/client.d.ts)
- [Architecture](docs/ARCHITECTURE.md), [database](docs/DATABASE.md), [Prisma schema](prisma/schema.prisma)
- [Security](docs/SECURITY.md), [testing](docs/TESTING.md), [deployment](docs/DEPLOYMENT.md), [ADRs](docs/adr/), [runbooks](docs/runbooks/)
- [Graphify report](graphify-out/GRAPH_REPORT.md) and [offline graph](graphify-out/graph.html)
