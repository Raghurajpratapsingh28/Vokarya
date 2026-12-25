# 001 · Single-host backend

Accepted. Use Node 22.24.0, Fastify 5.12.10, TypeScript 5.9.3, Prisma 7.10.1 with pg 8.23.1, PostgreSQL 17.12 and Python 3.13.18. Keep API and worker separately deployable. Compose and SQL migrations keep the target ARM64 server small. See [Prisma decision](007-prisma.md) for the ORM and migration boundary, [identity](002-auth.md) and [pairing](008-device-proof.md) for the security foundation.

TypeBox supplies shared JSON Schemas and static types. Fastify Swagger generates OpenAPI and openapi-typescript creates client declarations. Fastify Helmet, CORS and rate limiting plugins provide transport controls. Review package locks, audit output and image digests together. Benchmark before increasing concurrency.
