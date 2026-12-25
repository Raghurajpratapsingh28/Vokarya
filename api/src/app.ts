import type { ClipStorage } from './recordings/volume.ts';
import type { Limits } from './recordings/service.ts';
import { randomUUID } from 'node:crypto';
import Fastify, { LogController } from 'fastify';
import swagger from '@fastify/swagger';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { PrismaClient } from '@prisma/client';
import type { SecurityConfig } from './config.ts';
import type { Identity } from './auth/identity.ts';
import { registerHealth } from './health/routes.ts';
import { registerRoutes } from './routes.ts';
import { failure } from './errors.ts';

export interface Services {
  db: PrismaClient;
  identity: Identity;
  config: SecurityConfig;
  storage?: ClipStorage;
  limits?: Limits;
}
export function createApp(probe: () => Promise<void>, services?: Services) {
  const config = services?.config;
  const app = Fastify({
    logger: {
      level: 'info',
      base: null,
      redact: {
        paths: [
          'req',
          'res',
          'err',
          'body',
          'headers',
          'email',
          'otp',
          'token',
          'password',
          'signature',
          'authorization',
        ],
        remove: true,
      },
    },
    logController: new LogController({ disableRequestLogging: true }),
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    trustProxy: config?.trustProxy ? (_address: string, hop: number) => hop === 0 : false,
    requestTimeout: 15000,
    keepAliveTimeout: 10000,
    maxRequestsPerSocket: 500,
    connectionTimeout: 20000,
    bodyLimit: 16384,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false, useDefaults: false } },
  });
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Request-ID', req.id);
  });
  app.addHook('onResponse', async (req, reply) => {
    req.log.info(
      {
        route: req.routeOptions.url ?? 'unmatched',
        method: req.method,
        status: reply.statusCode,
        ms: Math.round(reply.elapsedTime),
      },
      'request',
    );
  });
  app.setNotFoundHandler((_, reply) => reply.code(404).send({ error: 'not_found' }));
  app.setErrorHandler((error, req, reply) => {
    const e = error as { statusCode?: number; publicCode?: string };
    if (req.routeOptions.url?.startsWith('/v1/recordings') && !e.statusCode)
      return reply.code(503).send({ error: 'recording_unavailable' });
    const status = e.statusCode && e.statusCode >= 400 && e.statusCode <= 599 ? e.statusCode : 500;
    if (status === 429 && !reply.hasHeader('retry-after')) reply.header('Retry-After', '60');
    return reply.code(status).send({
      error:
        e.publicCode ??
        (status === 429 ? 'rate_limited' : status < 500 ? 'invalid_request' : 'internal_error'),
    });
  });
  app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'AI Pendant API', version: '1.1.0' },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'Signed Better Auth session',
          },
        },
      },
    },
  });
  app.register(helmet);
  app.register(cors, {
    origin(origin, cb) {
      if (!origin) return cb(null, false);
      if (!config?.origins.includes(origin)) return cb(failure(403, 'origin_denied'), false);
      cb(null, true);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    exposedHeaders: ['X-Request-ID', 'Retry-After', 'X-Next-Cursor', 'Content-Disposition'],
    credentials: false,
  });
  app.register(rateLimit, { global: false, max: 120, timeWindow: 60000, cache: 5000 });
  app.register(async (routes) => {
    // Count anonymous requests before attempting session resolution.
    const limit = routes.createRateLimit();
    routes.addHook('onRequest', async (req) => {
      const hit = await limit(req);
      if (!hit.isAllowed && hit.isExceeded) throw failure(429, 'rate_limited');
    });
    registerHealth(routes, probe);
    if (services)
      registerRoutes(routes, services.db, services.identity, services.storage, services.limits);
  });
  return app;
}
