import { lstat, mkdir } from 'node:fs/promises';
import { createApp } from './app.ts';
import { createIdentity } from './auth/identity.ts';
import { loadConfig, securityConfig } from './config.ts';
import { database, readiness } from './db/client.ts';
import { readEnvironment } from './db/url.ts';
import { notificationAdapter } from './memory/reminders.ts';
import { maintenance } from './recordings/maintenance.ts';
import { privateVolume } from './recordings/volume.ts';

async function main() {
  const env = readEnvironment([
    'NODE_ENV',
    'HOST',
    'PORT',
    'DATABASE_URL',
    'RECORDINGS_DIR',
    'AUTH_SECRET',
    'CORS_ORIGINS',
    'TRUST_PROXY',
    'MAIL_TRANSPORT',
    'SMTP_HOST',
    'SMTP_USER',
    'SMTP_PASSWORD',
    'MAIL_FROM',
    'NOTIFICATION_RELAY_ENABLED',
    'NOTIFICATION_RELAY_URL',
    'NOTIFICATION_RELAY_KEY',
  ]);
  const { host, port, database: options } = loadConfig(env);
  const config = securityConfig(env);
  const db = database(options);
  const identity = createIdentity(db, config);
  const directory = env.RECORDINGS_DIR ?? 'recordings';
  if (!directory.trim()) throw Error('Invalid RECORDINGS_DIR');
  await mkdir(directory, { recursive: true, mode: 0o750 });
  if (!(await lstat(directory)).isDirectory()) throw Error('Invalid RECORDINGS_DIR');
  const storage = privateVolume(directory);
  const app = createApp(
    async () => {
      await readiness(db);
      await storage.capacity();
    },
    { db, identity, config, storage },
  );
  app.server.headersTimeout = 10000;
  app.server.maxConnections = 128;
  app.addHook('onClose', async () => db.$disconnect());
  maintenance(app, db, storage, notificationAdapter(env));
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    try {
      await app.close();
    } catch {
      process.exitCode = 1;
    }
  };
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, shutdown);
  try {
    await app.listen({ host, port });
  } catch (e) {
    await shutdown();
    throw e;
  }
}
main().catch(() => {
  console.error('API startup failed. Check configuration and listener availability.');
  process.exitCode = 1;
});
