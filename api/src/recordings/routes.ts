import type { FastifyInstance } from 'fastify';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import type { PrismaClient } from '@prisma/client';
import * as s from '../../../contracts/schema.ts';
import { failure } from '../errors.ts';
import { recordingService, type Limits } from './service.ts';
import type { ClipStorage } from './volume.ts';

export function recordingRoutes(
  app: FastifyInstance,
  db: PrismaClient,
  storage: ClipStorage,
  limits?: Limits,
) {
  const api = app.withTypeProvider<TypeBoxTypeProvider>();
  const service = recordingService(db, storage, limits);
  const security = [{ bearerAuth: [] as string[] }];
  const secure = { security, querystring: s.object({}) };
  const errors = {
    400: s.error,
    401: s.error,
    403: s.error,
    404: s.error,
    409: s.error,
    413: s.error,
    415: s.error,
    422: s.error,
    429: s.error,
    500: s.error,
    503: s.error,
  };
  const detail = { ...secure, params: s.byId, response: { ...errors, 200: s.clip } };
  api.post(
    '/v1/recordings',
    {
      schema: {
        ...secure,
        operationId: 'startRecording',
        body: s.startClip,
        response: { ...errors, 200: s.clip, 202: s.clip },
      },
    },
    async (r, reply) => {
      const result = await service.start(r.principal, r.body);
      return reply.code(result.ingestion === 'stored' ? 200 : 202).send(result);
    },
  );
  api.register(async (scope) => {
    const chunks = scope.withTypeProvider<TypeBoxTypeProvider>();
    chunks.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: s.chunkLimit },
      (_req, body, done) => done(null, body),
    );
    let active = 0;
    chunks.put(
      '/v1/recordings/:id/bytes',
      {
        bodyLimit: s.chunkLimit,
        onRequest: async (r, reply) => {
          if (
            r.headers['content-type'] !== 'application/octet-stream' ||
            r.headers['content-encoding']
          )
            throw failure(415, 'unsupported_media');
          const length = Number(r.headers['content-length']);
          if (!Number.isSafeInteger(length) || length < 1) throw failure(400, 'length_required');
          if (length > s.chunkLimit) throw failure(413, 'chunk_too_large');
          if (active >= 4) throw failure(503, 'upload_busy');
          active++;
          reply.raw.once('close', () => {
            active--;
          });
        },
        schema: {
          security,
          operationId: 'uploadRecordingChunk',
          params: s.byId,
          querystring: s.chunkOffset,
          consumes: ['application/octet-stream'],
          body: Type.Unsafe<Buffer>({}),
          response: { ...errors, 202: s.chunkProgress },
        },
      },
      async (r, reply) => {
        if (!Buffer.isBuffer(r.body) || r.body.length !== Number(r.headers['content-length']))
          throw failure(400, 'invalid_chunk');
        return reply
          .code(202)
          .send(await service.write(r.principal, r.params.id, Number(r.query.offset), r.body));
      },
    );
  });
  api.post(
    '/v1/recordings/:id/finalize',
    { schema: { ...detail, operationId: 'finalizeRecording' } },
    (r) => service.finalize(r.principal, r.params.id),
  );
  api.get(
    '/v1/recordings',
    {
      schema: {
        security,
        operationId: 'listRecordings',
        querystring: s.range,
        response: { ...errors, 200: s.list(s.clip) },
      },
    },
    (r) => service.list(r.principal, r.query),
  );
  api.get('/v1/recordings/:id', { schema: { ...detail, operationId: 'getRecording' } }, (r) =>
    service.detail(r.principal, r.params.id),
  );
  api.get(
    '/v1/recordings/:id/status',
    { schema: { ...detail, operationId: 'recordingStatus' } },
    (r) => service.detail(r.principal, r.params.id),
  );
  api.post(
    '/v1/recordings/:id/retry',
    { schema: { ...detail, operationId: 'retryTranscription' } },
    (r) => service.retry(r.principal, r.params.id),
  );
  api.delete(
    '/v1/recordings/:id',
    {
      schema: {
        ...secure,
        operationId: 'deleteRecording',
        params: s.byId,
        response: { ...errors, 200: s.removal },
      },
    },
    (r) => service.remove(r.principal, r.params.id),
  );
}
