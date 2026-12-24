import { defineConfig } from 'prisma/config';

// Introspection only. The migration ledger is owned by db/migrate.sh.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: { url: process.env.PENDANT_INTROSPECTION_URL ?? 'postgresql://invalid@localhost:1/disabled' },
});
