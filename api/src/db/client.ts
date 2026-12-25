import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PoolConfig } from 'pg';

export async function readiness(db: PrismaClient) {
  await db.$queryRaw`SELECT j.id, u.id, h.binding_epoch, j.lease_token, r.uploaded_bytes, r.audio_expired_at FROM jobs j, users u, hardware_keys h, recordings r LIMIT 0`;
}

export function database(config: PoolConfig) {
  const adapter = new PrismaPg(
    { ...config, options: '-c timezone=UTC' },
    { onPoolError: () => console.warn('{"event":"db_connection_lost"}') },
  );
  return new PrismaClient({
    adapter,
    log: [],
    errorFormat: 'minimal',
    transactionOptions: { maxWait: 2000, timeout: 4000 },
  });
}
