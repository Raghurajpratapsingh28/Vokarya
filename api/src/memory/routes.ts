import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { PrismaClient } from '@prisma/client';
import { Type } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import * as s from '../../../contracts/schema.ts';
import { notesStore } from '../notes/repository.ts';
import { pointStore } from './points.ts';
import { portability } from './portability.ts';
import { reminderStore } from './reminders.ts';
import { taskStore } from './tasks.ts';
import { timeline } from './timeline.ts';

export function memoryRoutes(app: FastifyInstance, db: PrismaClient) {
  const api = app.withTypeProvider<TypeBoxTypeProvider>();
  const line = timeline(db),
    tasks = taskStore(db),
    points = pointStore(db),
    alarms = reminderStore(db),
    portable = portability(db),
    notes = notesStore(db);
  const secure = { security: [{ bearerAuth: [] as string[] }], querystring: s.object({}) };
  const errors = {
    400: s.error,
    401: s.error,
    403: s.error,
    404: s.error,
    409: s.error,
    410: s.error,
    413: s.error,
    415: s.error,
    429: s.error,
    500: s.error,
    503: s.error,
  };
  api.get(
    '/v1/today',
    { schema: { ...secure, operationId: 'today', response: { ...errors, 200: s.home } } },
    (r) => line.home(r.principal),
  );
  api.get(
    '/v1/conversations',
    {
      schema: {
        ...secure,
        operationId: 'listConversations',
        querystring: s.range,
        response: { ...errors, 200: s.list(s.conversation) },
      },
    },
    (r) => line.list(r.principal, r.query),
  );
  api.get(
    '/v1/conversations/:id',
    {
      schema: {
        ...secure,
        operationId: 'readConversation',
        params: s.byId,
        response: { ...errors, 200: s.conversationDetail },
      },
    },
    (r) => line.detail(r.principal, r.params.id),
  );
  api.patch(
    '/v1/conversations/:id',
    {
      schema: {
        ...secure,
        operationId: 'editTitle',
        params: s.byId,
        body: s.editTitle,
        response: { ...errors, 200: s.updated },
      },
    },
    (r) => line.title(r.principal, r.params.id, r.body.title, r.body.version),
  );
  api.post(
    '/v1/conversations/:id/reprocess',
    {
      config: { rateLimit: { max: 10, timeWindow: 60000 } },
      schema: {
        ...secure,
        operationId: 'reprocessNotes',
        params: s.byId,
        body: s.checkVersion,
        response: { ...errors, 202: s.updated },
      },
    },
    async (r, reply) =>
      reply.code(202).send(await line.reprocess(r.principal, r.params.id, r.body.version)),
  );
  api.delete(
    '/v1/conversations/:id',
    {
      schema: {
        ...secure,
        operationId: 'deleteConversation',
        params: s.byId,
        response: { ...errors, 200: s.removal },
      },
    },
    (r) => line.remove(r.principal, r.params.id),
  );
  api.get(
    '/v1/removals/:id',
    {
      schema: {
        ...secure,
        operationId: 'readRemoval',
        params: s.byId,
        response: { ...errors, 200: s.removalState },
      },
    },
    (r) => line.removal(r.principal, r.params.id),
  );
  api.patch(
    '/v1/transcripts/:id',
    {
      schema: {
        ...secure,
        operationId: 'correctTranscript',
        params: s.byId,
        body: s.transcriptEdit,
        response: { ...errors, 200: s.byId },
      },
    },
    (r) => notes.correct(r.principal, r.body.segmentId, r.body.version, r.body.text, r.params.id),
  );
  api.get(
    '/v1/journals',
    {
      schema: {
        ...secure,
        operationId: 'listJournals',
        querystring: s.range,
        response: { ...errors, 200: s.list(s.dayEntry) },
      },
    },
    (r) => line.days(r.principal, r.query),
  );
  api.patch(
    '/v1/journals/:day',
    {
      schema: {
        ...secure,
        operationId: 'editJournal',
        params: s.byDay,
        body: s.editJournal,
        response: { ...errors, 200: s.updated },
      },
    },
    (r) => line.editDay(r.principal, r.params.day, r.body.text, r.body.version),
  );
  api.get(
    '/v1/points',
    {
      schema: {
        ...secure,
        operationId: 'listPoints',
        querystring: s.pointQuery,
        response: { ...errors, 200: s.list(s.point) },
      },
    },
    (r) => points.list(r.principal, r.query),
  );
  api.patch(
    '/v1/points/:id',
    {
      schema: {
        ...secure,
        operationId: 'editPoint',
        params: s.byId,
        body: s.pointEdit,
        response: { ...errors, 200: s.updated },
      },
    },
    (r) => points.change(r.principal, r.params.id, r.body),
  );
  api.delete(
    '/v1/points/:id',
    {
      schema: {
        ...secure,
        operationId: 'removePoint',
        params: s.byId,
        response: { ...errors, 200: s.ok },
      },
    },
    (r) => points.change(r.principal, r.params.id),
  );
  api.get(
    '/v1/tasks',
    {
      schema: {
        ...secure,
        operationId: 'listTasks',
        querystring: s.taskQuery,
        response: { ...errors, 200: s.list(s.candidate) },
      },
    },
    (r) => tasks.list(r.principal, r.query),
  );
  api.get(
    '/v1/tasks/:id',
    {
      schema: {
        ...secure,
        operationId: 'readTask',
        params: s.byId,
        response: { ...errors, 200: s.candidate },
      },
    },
    (r) => tasks.read(r.principal, r.params.id),
  );
  api.post(
    '/v1/tasks',
    {
      schema: {
        ...secure,
        operationId: 'createTask',
        body: s.newTask,
        response: { ...errors, 201: s.candidate },
      },
    },
    async (r, reply) => reply.code(201).send(await tasks.create(r.principal, r.body)),
  );
  api.patch(
    '/v1/tasks/:id',
    {
      schema: {
        ...secure,
        operationId: 'editTask',
        params: s.byId,
        body: s.editTask,
        response: { ...errors, 200: s.candidate },
      },
    },
    (r) => tasks.edit(r.principal, r.params.id, r.body),
  );
  api.delete(
    '/v1/tasks/:id',
    {
      schema: {
        ...secure,
        operationId: 'deleteTask',
        params: s.byId,
        response: { ...errors, 200: s.ok },
      },
    },
    (r) => tasks.remove(r.principal, r.params.id),
  );
  api.post(
    '/v1/tasks/:id/reminders',
    {
      schema: {
        ...secure,
        operationId: 'scheduleReminder',
        params: s.byId,
        body: s.schedule,
        response: { ...errors, 200: s.reminder },
      },
    },
    (r) => alarms.create(r.principal, r.params.id, r.body),
  );
  api.get(
    '/v1/reminders',
    {
      schema: {
        ...secure,
        operationId: 'listReminders',
        querystring: s.reminderQuery,
        response: { ...errors, 200: s.list(s.reminder) },
      },
    },
    (r) => alarms.list(r.principal, r.query),
  );
  api.patch(
    '/v1/reminders/:id',
    {
      schema: {
        ...secure,
        operationId: 'rescheduleReminder',
        params: s.byId,
        body: s.reschedule,
        response: { ...errors, 200: s.reminder },
      },
    },
    (r) => alarms.change(r.principal, r.params.id, r.body),
  );
  api.delete(
    '/v1/reminders/:id',
    {
      schema: {
        ...secure,
        operationId: 'cancelReminder',
        params: s.byId,
        response: { ...errors, 200: s.ok },
      },
    },
    (r) => alarms.cancel(r.principal, r.params.id),
  );
  api.get(
    '/v1/search',
    {
      config: { rateLimit: { max: 60, timeWindow: 60000 } },
      schema: {
        ...secure,
        operationId: 'searchMemory',
        querystring: s.searchQuery,
        response: { ...errors, 200: s.results },
      },
    },
    (r) => portable.search(r.principal, r.query),
  );
  api.post(
    '/v1/exports/:id/authorize',
    {
      config: { rateLimit: { max: 10, timeWindow: 60000 } },
      schema: {
        ...secure,
        operationId: 'authorizeExport',
        params: s.byId,
        body: s.issueGrant,
        response: { ...errors, 200: s.ticket },
      },
    },
    (r) => portable.authorize(r.principal, r.params.id, r.body),
  );
  api.post(
    '/v1/exports/:id/download',
    {
      schema: {
        ...secure,
        params: s.byId,
        operationId: 'downloadExport',
        body: s.download,
        response: { ...errors, 200: Type.Unsafe<Buffer>({}) },
      },
    },
    async (r, reply) => {
      const { body, markdown, nextCursor } = await portable.download(
        r.principal,
        r.params.id,
        r.body,
      );
      if (nextCursor) reply.header('X-Next-Cursor', nextCursor);
      return reply
        .header('Content-Disposition', `attachment; filename="pendant.${markdown ? 'md' : 'json'}"`)
        .type(markdown ? 'text/markdown; charset=utf-8' : 'application/json')
        .send(Buffer.from(body));
    },
  );
}
