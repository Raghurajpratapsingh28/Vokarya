import { chunkLimit } from '../contracts/schema.ts';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import openapiTS, { astToString } from 'openapi-typescript';
import { createApp } from '../api/src/app.ts';
import { database } from '../api/src/db/client.ts';
import { securityConfig } from '../api/src/config.ts';
import { createIdentity } from '../api/src/auth/identity.ts';

const db = database({ host: '127.0.0.1', port: 1 });
const config = securityConfig({ AUTH_SECRET: randomBytes(32).toString('hex') });
const app = createApp(async () => {}, { db, config, identity: createIdentity(db, config) });
await app.ready();
const spec = app.swagger();
// Fastify validates a Buffer. Describe its wire representation for native clients.
spec.paths['/v1/recordings/{id}/bytes'].put.requestBody = {
  required: true,
  content: {
    'application/octet-stream': {
      schema: { type: 'string', format: 'binary', maxLength: chunkLimit },
    },
  },
};
await app.close();
await db.$disconnect();
const types = astToString(await openapiTS(spec));
for (const [file, content] of [
  ['contracts/openapi.json', JSON.stringify(spec)],
  ['contracts/client.d.ts', types],
]) {
  const formatted = execFileSync('node_modules/.bin/biome', ['format', '--stdin-file-path', file], {
    input: content,
    encoding: 'utf8',
    maxBuffer: 4000000,
  });
  if (process.argv.includes('--check')) {
    if (formatted !== readFileSync(file, 'utf8'))
      throw Error('Stale API contracts. Run make contracts');
  } else writeFileSync(file, formatted);
}
