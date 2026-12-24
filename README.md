# AI Pendant backend

Fastify, TypeScript, Better Auth and Prisma on PostgreSQL, with an idle Python worker. The API supports OTP sign-in, database sessions, account preferences, privacy request tracking and proof-based device pairing. Health contracts are preserved. Audio ingestion, export file generation, final deletion, transcription and AI processing are pending. Use synthetic data.

## Run locally

Use Node 22.24.0, Python 3.13, Ruff 0.12.0 and Docker Compose v2. Integration tests run independently with native PostgreSQL server and client tools. See [development](docs/DEVELOPMENT.md).

```sh
make setup
make check
make integration
make start
make smoke
make status
make stop
```

Setup generates Prisma Client and local credentials. Startup applies SQL migrations. The development API binds to localhost port 3000. Without SMTP, delivery returns 503. `make integration` exercises the real auth and pairing flows with an in-process mailbox, ephemeral hardware keys and a disposable database. `make deploy` is only a configuration preflight.

## References

- [Progress](docs/PROGRESS.md), [agent instructions](AGENTS.md), [PRD](docs/PRD.md)
- [API and pairing](docs/API.md), [OpenAPI](contracts/openapi.json), [TypeScript client types](contracts/client.d.ts)
- [Architecture](docs/ARCHITECTURE.md), [database](docs/DATABASE.md), [Prisma schema](prisma/schema.prisma)
- [Security](docs/SECURITY.md), [testing](docs/TESTING.md), [deployment](docs/DEPLOYMENT.md), [ADRs](docs/adr/), [runbooks](docs/runbooks/)
- [Graphify report](graphify-out/GRAPH_REPORT.md) and [offline graph](graphify-out/graph.html)
