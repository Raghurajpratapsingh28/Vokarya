import { spawnSync } from 'node:child_process';
import { DatabaseConfigError, databaseUrl, readEnvironment } from '../api/src/db/url.ts';

function migrate() {
  // An injected target must never inherit credentials for another database from disk.
  const env =
    process.env.DATABASE_URL !== undefined
      ? process.env
      : readEnvironment([
          'DATABASE_URL',
          'MIGRATION_USER',
          'MIGRATION_PASSWORD',
          'POSTGRES_PASSWORD',
        ]);
  const url = databaseUrl(env.DATABASE_URL);
  const params = url.searchParams;
  const bundled = url.hostname === 'db' && !params.has('host');
  if (bundled && process.env.PENDANT_COMPOSE_MIGRATOR !== '1') {
    return spawnSync('sh', ['scripts/dev.sh', 'migrate'], { stdio: 'inherit' }).status ?? 1;
  }
  const runtimeUser = decodeURIComponent(url.username);
  const runtimePassword = decodeURIComponent(url.password);
  const bootstrap = bundled && runtimeUser === 'pendant_api';
  const user = env.MIGRATION_USER || (bootstrap ? 'postgres' : runtimeUser);
  const password = env.MIGRATION_USER
    ? env.MIGRATION_PASSWORD
    : bootstrap
      ? env.POSTGRES_PASSWORD
      : runtimePassword;
  if (!!env.MIGRATION_USER !== !!env.MIGRATION_PASSWORD)
    throw new DatabaseConfigError('Incomplete migration credentials');
  if (
    runtimeUser === 'pendant_api' &&
    (!runtimePassword || user === 'pendant_api' || !password || password === runtimePassword)
  ) {
    throw new DatabaseConfigError(
      'The limited pendant_api role requires separate migration credentials',
    );
  }

  // Keep connection secrets off argv. Use only URL-derived libpq settings.
  const workerPassword = bootstrap ? process.env.WORKER_DB_PASSWORD : undefined;
  if (
    workerPassword &&
    (!/^[a-f0-9]{64}$/.test(workerPassword) ||
      workerPassword === password ||
      workerPassword === runtimePassword)
  )
    throw new DatabaseConfigError('Invalid WORKER_DB_PASSWORD');
  const aiPassword = bootstrap ? process.env.AI_DB_PASSWORD : undefined;
  if (
    aiPassword &&
    (!/^[a-f0-9]{64}$/.test(aiPassword) ||
      [password, workerPassword, runtimePassword].includes(aiPassword))
  )
    throw new DatabaseConfigError('Invalid AI_DB_PASSWORD');
  const pg: NodeJS.ProcessEnv = {
    PENDANT_CREATE_AI: aiPassword ? 'true' : 'false',
    AI_DB_PASSWORD: aiPassword,
    PENDANT_CREATE_WORKER: workerPassword ? 'true' : 'false',
    WORKER_DB_PASSWORD: workerPassword,
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    PGHOST: params.get('host') ?? url.hostname.replace(/^\[|\]$/g, ''),
    PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGUSER: user,
    PGPASSWORD: password,
    PGCONNECT_TIMEOUT: params.get('connect_timeout') || '10',
    PGOPTIONS: '-c timezone=UTC',
    PGAPPNAME: params.get('application_name') || 'pendant-migrate',
    PENDANT_MIGRATION_READY: '1',
    PENDANT_CREATE_LOGIN: runtimeUser === 'pendant_api' ? 'true' : 'false',
    PENDANT_ROLE_PASSWORD: runtimeUser === 'pendant_api' ? runtimePassword : '',
  };
  for (const param of ['sslmode', 'sslcert', 'sslrootcert', 'sslkey', 'channel_binding']) {
    const value = params.get(param);
    if (value) pg[`PG${param.replace('_', '').toUpperCase()}`] = value;
  }
  const run = spawnSync('sh', ['db/migrate.sh'], { env: pg, stdio: 'inherit' });
  return run.status ?? 1;
}

try {
  process.exitCode = migrate();
} catch (error) {
  console.error(
    error instanceof DatabaseConfigError
      ? error.message
      : 'Unable to configure database migrations',
  );
  process.exitCode = 1;
}
