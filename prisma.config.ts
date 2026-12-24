import { defineConfig } from 'prisma/config';
import { databaseUrl, readEnvironment } from './api/src/db/url.ts';

const { DATABASE_URL } = readEnvironment(['DATABASE_URL']);

// Client generation during image builds requires no credentials.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: DATABASE_URL === undefined ? undefined : { url: databaseUrl(DATABASE_URL).href },
});
