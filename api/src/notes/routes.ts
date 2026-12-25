import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import * as s from '../../../contracts/schema.ts';
import { notesStore } from './repository.ts';

export function notesRoutes(app: FastifyInstance, db: PrismaClient) {
  const api = app.withTypeProvider<TypeBoxTypeProvider>();
  const store = notesStore(db);
  const secure = { security: [{ bearerAuth: [] as string[] }], querystring: s.object({}) };
  const errors = {
    400: s.error,
    401: s.error,
    404: s.error,
    409: s.error,
    413: s.error,
    429: s.error,
    500: s.error,
  };
  api.get(
    '/v1/recordings/:id/transcript',
    {
      schema: {
        ...secure,
        params: s.byId,
        operationId: 'readTranscript',
        querystring: s.history,
        response: { ...errors, 200: s.transcript },
      },
    },
    (r) => store.transcript(r.principal, r.params.id, r.query.version),
  );
  api.get(
    '/v1/conversations/:id/transcript',
    {
      schema: {
        ...secure,
        params: s.byId,
        querystring: s.page,
        operationId: 'conversationTranscript',
        response: { ...errors, 200: s.conversationText },
      },
    },
    (r) => store.conversation(r.principal, r.params.id, r.query),
  );
  api.patch(
    '/v1/transcript-segments/:id',
    {
      schema: {
        ...secure,
        params: s.byId,
        operationId: 'correctSegment',
        body: s.correction,
        response: { ...errors, 200: s.byId },
      },
    },
    (r) => store.correct(r.principal, r.params.id, r.body.version, r.body.text),
  );
  api.get(
    '/v1/conversations/:id/notes',
    {
      schema: {
        ...secure,
        params: s.byId,
        querystring: s.page,
        operationId: 'conversationNotes',
        response: { ...errors, 200: s.notes },
      },
    },
    (r) => store.notes(r.principal, r.params.id, r.query),
  );
  api.get(
    '/v1/journals/:day',
    {
      schema: {
        ...secure,
        params: s.byDay,
        operationId: 'dailyJournal',
        response: { ...errors, 200: s.journal },
      },
    },
    (r) => store.journal(r.principal, r.params.day),
  );
  api.get(
    '/v1/ai/usage',
    { schema: { ...secure, operationId: 'aiUsage', response: { ...errors, 200: s.usage } } },
    (r) => store.usage(r.principal),
  );
}
