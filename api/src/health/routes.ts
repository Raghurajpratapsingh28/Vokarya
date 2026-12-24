import type { FastifyInstance } from 'fastify';

import contracts from '../../../contracts/health.json' with { type: 'json' };

export function registerHealth(app: FastifyInstance, probe: () => Promise<void>) {
  app.get('/health/live', { schema: { response: contracts.live } }, async () => ({ status: 'ok' }));
  app.get('/health/ready', { schema: { response: contracts.ready } }, async (_, reply) => {
    try {
      await probe();
      return { status: 'ready' };
    } catch {
      return reply.code(503).send({ status: 'unavailable' });
    }
  });
}
