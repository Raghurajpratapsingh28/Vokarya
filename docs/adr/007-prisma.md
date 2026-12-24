# 007 · Prisma ORM with SQL migrations

Accepted. Use the requested Prisma ORM 7.10.1 with the PostgreSQL driver adapter and locally generated client. Better Auth 1.7.32 uses its Prisma adapter. Runtime queries share a three-connection pool and UTC database sessions. Type-safe repository operations use owner predicates. Tagged parameterized SQL through Prisma covers the owner row lock, atomic OTP quota upsert and zero-row readiness check.

Keep the original migration ledger and ARM64-compatible `psql` runner as the only writer of database structure. Avoid a second history for deployed 001 databases. SQL carries grants, partial uniqueness, triggers, generated targets, check constraints and legacy validation rules. The generated schema uses `partialIndexes`. Run `make models` on a clean disposable cluster to update the schema and client. `make integration` checks Prisma drift and runtime behavior.

Use one `DATABASE_URL` for the Prisma datasource, PrismaPg pool and SQL runner. Use Node's built-in env parser from the project root, with injected values taking precedence. Generate the client offline without embedding credentials. The migrator can substitute a more privileged login while retaining the URL's host, port, database and TLS settings. Compose uses this separation by default. Introspection and integration tests supply isolated URLs.

Pin ORM packages together. The Better Auth adapter supports Prisma 7. The lockfile overrides transitive Effect and mysql2 versions to resolve registry advisories. There is no MySQL service. Reassess overrides at upgrades. Generate during setup and container build, never at runtime on the small VM.
