import { readEnvironment } from './db/url.ts';
import { createApp } from './app.ts';
import { loadConfig, securityConfig } from './config.ts';
import { database, readiness } from './db/client.ts';
import { createIdentity } from './auth/identity.ts';

async function main() {
  const env = readEnvironment([
    'NODE_ENV',
    'HOST',
    'PORT',
    'DATABASE_URL',
    'AUTH_SECRET',
    'CORS_ORIGINS',
    'TRUST_PROXY',
    'MAIL_TRANSPORT',
    'SMTP_HOST',
    'SMTP_USER',
    'SMTP_PASSWORD',
    'MAIL_FROM',
  ]);
  const { host, port, database: options } = loadConfig(env);
  const config = securityConfig(env);
  const db = database(options);
  const identity = createIdentity(db, config);
  const app = createApp(() => readiness(db), { db, identity, config });
  app.addHook('onClose', async () => db.$disconnect());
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
