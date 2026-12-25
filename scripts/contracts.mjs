import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import openapiTS, { astToString } from 'openapi-typescript';
import { createApp } from '../api/src/app.ts';
import { createIdentity } from '../api/src/auth/identity.ts';
import { securityConfig } from '../api/src/config.ts';
import { database } from '../api/src/db/client.ts';
import { chunkLimit } from '../contracts/schema.ts';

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

spec.info.version = '1.1.0';
spec.info.description =
  'Use the signed session from OTP verification as a Bearer token. Treat evidence text as untrusted. Follow nextCursor until null with unchanged filters. Dates are inclusive local calendar dates. Upload bytes and export attachments use their stated wire types.';
const examples = {
  editTitle: { title: 'Design review', version: 1 },
  editTask: { status: 'confirmed', version: 1, priority: 'high' },
  createTask: {
    title: 'Check inventory',
    owner: 'me',
    deadline: { date: '2027-01-05', time: '09:30', timezone: 'Asia/Kolkata' },
  },
  editJournal: { version: 2, text: 'Review complete' },
  editPoint: { version: 1, bookmarked: true },
  scheduleReminder: { scheduledAt: '2027-01-05T03:30:00Z', timezone: 'Asia/Kolkata' },
  authorizeExport: { format: 'markdown', day: '2027-01-05' },
  editSettings: { notifications: true, externalAiOptIn: false, audioRetentionDays: 7 },
  reprocessNotes: { version: 3 },
};
const descriptions = {
  200: 'Successful response',
  201: 'Created',
  202: 'Accepted for processing',
  400: 'Invalid fields, time or cursor',
  401: 'Missing, revoked or expired session',
  403: 'Consent or fresh sign-in required',
  404: 'Missing or outside this account',
  409: 'Conflict. Refresh the resource or retry after recomputation',
  410: 'Authorization expired',
  413: 'Payload too large',
  415: 'Unsupported media type',
  422: 'Invalid bytes or checksum',
  429: 'Rate or quota limit',
  500: 'Internal failure',
  503: 'Dependency unavailable',
};
for (const [path, operations] of Object.entries(spec.paths)) {
  for (const op of Object.values(operations)) {
    if (examples[op.operationId])
      op.requestBody.content['application/json'].example = examples[op.operationId];
    for (const p of op.parameters ?? []) {
      if (p.name === 'cursor')
        p.description = 'Pass the previous nextCursor unchanged. Keep all other filters fixed.';
      if (p.name === 'limit')
        p.description = path.endsWith('/transcript')
          ? 'Default 3 clips, capped at 5.'
          : 'Default 20, maximum 50.';
    }
    for (const [code, r] of Object.entries(op.responses))
      r.description = descriptions[code] ?? r.description;
  }
}
spec.paths['/v1/exports/{id}/download'].post.responses['200'] = {
  description: 'Private attachment. Repeat with the next cursor until the header is absent.',
  headers: { 'X-Next-Cursor': { schema: { type: 'string' } } },
  content: {
    'text/markdown': { schema: { type: 'string' } },
    'application/json': {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['items', 'nextCursor'],
        properties: {
          nextCursor: { anyOf: [{ type: 'string' }, { type: 'null' }] },
          items: {
            type: 'array',
            items: {
              type: 'object',
              required: ['id', 'kind', 'day', 'text', 'details', 'recordingId', 'conversationId'],
              properties: {
                id: { type: 'string', format: 'uuid' },
                kind: { type: 'string' },
                day: { type: ['string', 'null'] },
                text: { type: 'string' },
                details: { type: 'object', additionalProperties: true },
                recordingId: { type: ['string', 'null'] },
                conversationId: { type: ['string', 'null'] },
              },
            },
          },
        },
      },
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
