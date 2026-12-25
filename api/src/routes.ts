import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import * as s from '../../contracts/schema.ts';
import { accountStore } from './account/repository.ts';
import type { Identity, Principal } from './auth/identity.ts';
import { deviceStore } from './devices/repository.ts';
import { failure } from './errors.ts';
import { memoryRoutes } from './memory/routes.ts';
import { notesRoutes } from './notes/routes.ts';
import { recordingRoutes } from './recordings/routes.ts';
import type { Limits } from './recordings/service.ts';
import { type ClipStorage, privateVolume } from './recordings/volume.ts';

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal;
  }
}
const errors = {
  400: s.error,
  401: s.error,
  403: s.error,
  404: s.error,
  409: s.error,
  413: s.error,
  415: s.error,
  429: s.error,
  500: s.error,
  503: s.error,
};
const empty = s.object({});
const secure = { security: [{ bearerAuth: [] as string[] }], querystring: empty };
const success = { ...errors, 200: s.ok };
const rate = (max: number) => ({ rateLimit: { max, timeWindow: 60000 } });

export function registerRoutes(
  app: FastifyInstance,
  db: PrismaClient,
  identity: Identity,
  storage: ClipStorage = privateVolume('recordings'),
  limits?: Limits,
) {
  const auth = app.withTypeProvider<TypeBoxTypeProvider>();
  auth.post(
    '/v1/auth/otp/request',
    {
      config: rate(10),
      schema: {
        operationId: 'requestOTP',
        querystring: empty,
        body: s.sendCode,
        response: { ...errors, 202: s.ok },
      },
    },
    async (req, reply) => {
      await identity.send(req.body.email);
      return reply.code(202).send({ ok: true });
    },
  );
  auth.post(
    '/v1/auth/otp/verify',
    {
      config: rate(20),
      schema: {
        operationId: 'verifyOTP',
        querystring: empty,
        body: s.verifyCode,
        response: { ...errors, 200: s.token },
      },
    },
    (req) => identity.verify(req.body.email, req.body.otp),
  );

  // Only the two OTP handlers above are public under /v1.
  app.register(async (protectedApp) => {
    const api = protectedApp.withTypeProvider<TypeBoxTypeProvider>();
    const account = accountStore(db);
    const devices = deviceStore(db);
    api.decorateRequest('principal');
    api.addHook('onRequest', async (req) => {
      req.principal = await identity.authenticate(
        req.headers.authorization,
        req.routeOptions.url === '/v1/auth/refresh',
      );
    });
    api.addHook('preValidation', async (req) => {
      if (req.body !== undefined && !req.routeOptions.schema?.body)
        throw failure(400, 'invalid_request');
    });
    recordingRoutes(protectedApp, db, storage, limits);
    notesRoutes(protectedApp, db);
    memoryRoutes(protectedApp, db);
    api.post(
      '/v1/auth/refresh',
      {
        schema: {
          ...secure,
          operationId: 'refreshSession',
          response: { ...errors, 200: s.session },
        },
      },
      async ({ principal: p }) => ({
        id: p.sessionId,
        createdAt: p.createdAt.toISOString(),
        expiresAt: p.expiresAt,
        current: true,
      }),
    );
    api.post(
      '/v1/auth/sign-out',
      { schema: { ...secure, operationId: 'signOut', response: success } },
      (r) => account.revoke(r.principal, r.principal.sessionId),
    );
    api.get(
      '/v1/auth/sessions',
      {
        schema: {
          ...secure,
          operationId: 'listSessions',
          querystring: s.page,
          response: { ...errors, 200: s.list(s.session) },
        },
      },
      (r) => account.sessions(r.principal, r.query),
    );
    api.delete(
      '/v1/auth/sessions/:id',
      { schema: { ...secure, operationId: 'revokeSession', params: s.byId, response: success } },
      (r) => account.revoke(r.principal, r.params.id),
    );
    api.get(
      '/v1/me',
      { schema: { ...secure, operationId: 'currentUser', response: { ...errors, 200: s.me } } },
      (r) => account.profile(r.principal),
    );
    api.patch(
      '/v1/me',
      {
        schema: {
          ...secure,
          operationId: 'editProfile',
          body: s.profile,
          response: { ...errors, 200: s.me },
        },
      },
      (r) => account.profile(r.principal, r.body.name),
    );
    api.get(
      '/v1/settings',
      {
        schema: {
          ...secure,
          operationId: 'readSettings',
          response: { ...errors, 200: s.settingsResult },
        },
      },
      (r) => account.settings(r.principal),
    );
    api.patch(
      '/v1/settings',
      {
        schema: {
          ...secure,
          operationId: 'editSettings',
          body: s.settingsPatch,
          response: { ...errors, 200: s.settingsResult },
        },
      },
      (r) => account.settings(r.principal, r.body),
    );
    api.post(
      '/v1/exports',
      {
        schema: {
          ...secure,
          operationId: 'requestExport',
          response: { ...errors, 202: s.tracking },
        },
      },
      async (r, reply) => reply.code(202).send(await account.requestExport(r.principal)),
    );
    api.get(
      '/v1/exports/:id',
      {
        schema: {
          ...secure,
          operationId: 'exportStatus',
          params: s.byId,
          response: { ...errors, 200: s.tracking },
        },
      },
      (r) => account.exportStatus(r.principal, r.params.id),
    );
    api.delete(
      '/v1/account',
      {
        schema: {
          ...secure,
          operationId: 'requestDeletion',
          body: s.deletion,
          response: { ...errors, 202: s.tracking },
        },
      },
      async (r, reply) => reply.code(202).send(await account.deleteAccount(r.principal)),
    );
    api.post(
      '/v1/devices/challenges',
      {
        config: rate(15),
        schema: {
          ...secure,
          operationId: 'preparePairing',
          body: s.challengeRequest,
          response: { ...errors, 200: s.challenge },
        },
      },
      (r) => devices.challenge(r.principal, r.body.hardwareId),
    );
    api.post(
      '/v1/devices/pair',
      {
        config: rate(15),
        schema: {
          ...secure,
          operationId: 'pair',
          body: s.pairing,
          response: { ...errors, 201: s.device },
        },
      },
      async (r, reply) => reply.code(201).send(await devices.pair(r.principal, r.body)),
    );
    api.get(
      '/v1/devices',
      {
        schema: {
          ...secure,
          operationId: 'listDevices',
          querystring: s.page,
          response: { ...errors, 200: s.list(s.device) },
        },
      },
      (r) => devices.list(r.principal, r.query),
    );
    api.get(
      '/v1/devices/:id',
      {
        schema: {
          ...secure,
          operationId: 'readDevice',
          params: s.byId,
          response: { ...errors, 200: s.device },
        },
      },
      (r) => devices.get(r.principal, r.params.id),
    );
    api.post(
      '/v1/devices/:id/status',
      {
        schema: {
          ...secure,
          operationId: 'reportDeviceStatus',
          params: s.byId,
          body: s.telemetry,
          response: { ...errors, 200: s.device },
        },
      },
      (r) => devices.status(r.principal, r.params.id, r.body),
    );
    api.post(
      '/v1/devices/:id/revoke',
      { schema: { ...secure, operationId: 'revokeDevice', params: s.byId, response: success } },
      (r) => devices.remove(r.principal, r.params.id, false),
    );
    api.delete(
      '/v1/devices/:id',
      { schema: { ...secure, operationId: 'unpair', params: s.byId, response: success } },
      (r) => devices.remove(r.principal, r.params.id, true),
    );
  });
}
