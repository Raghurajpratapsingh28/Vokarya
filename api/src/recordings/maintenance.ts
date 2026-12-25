import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { reconcile } from './service.ts';
import type { ClipStorage } from './volume.ts';

export async function metrics(db: PrismaClient, storage: ClipStorage) {
  const [jobs] = await db.$queryRaw<{ pending: number; failed: number; oldest_seconds: number }[]>`
    SELECT count(*) FILTER (WHERE status='queued')::int AS pending,
      count(*) FILTER (WHERE status='failed')::int AS failed,
      COALESCE(EXTRACT(EPOCH FROM now()-min(created_at) FILTER (WHERE status='queued')),0)::float8 AS oldest_seconds
    FROM jobs WHERE status IN ('queued','failed')`;
  return { ...jobs, ...(await storage.capacity()) };
}

export function maintenance(app: FastifyInstance, db: PrismaClient, storage: ClipStorage) {
  const scan = {};
  let uploadErrors = 0;
  app.addHook('onRequestAbort', async (req) => {
    if (req.routeOptions.url?.startsWith('/v1/recordings')) uploadErrors++;
  });
  let pending: Promise<void> | undefined;
  let timer: NodeJS.Timeout;
  app.addHook('onResponse', async (req, reply) => {
    if (
      req.routeOptions.url?.startsWith('/v1/recordings') &&
      ['PUT', 'POST'].includes(req.method) &&
      reply.statusCode >= 400
    )
      uploadErrors++;
  });
  const tick = async () => {
    try {
      const cleanupFailures = await reconcile(db, storage, Date.now(), scan);
      app.log.info({
        event: 'ingestion_metrics',
        uploadErrors,
        cleanupFailures,
        ...(await metrics(db, storage)),
      });
    } catch {
      app.log.warn({ event: 'ingestion_maintenance_failed' });
    }
  };
  function start() {
    if (!pending)
      pending = tick().finally(() => {
        pending = undefined;
      });
  }
  app.addHook('onReady', async () => {
    start();
    timer = setInterval(start, 60000);
    timer.unref();
  });
  app.addHook('onClose', async () => {
    clearInterval(timer);
    await pending;
  });
}
