import { databaseUrl } from './db/url.ts';

export function loadConfig(env: NodeJS.ProcessEnv) {
  const mode = env.NODE_ENV ?? 'development';
  if (!['test', 'development', 'production'].includes(mode)) throw new Error('Invalid NODE_ENV');
  const host = env.HOST ?? '127.0.0.1';
  if (!['127.0.0.1', '0.0.0.0'].includes(host)) throw new Error('Invalid HOST');
  const port = env.PORT ?? '3000';
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new Error('Invalid PORT');
  const url = databaseUrl(env.DATABASE_URL);
  return {
    host,
    port: Number(port),
    database: {
      connectionString: url.href,
      enableChannelBinding: url.searchParams.get('channel_binding') === 'require',
      max: 3,
      connectionTimeoutMillis: 1500,
      query_timeout: 2000,
      statement_timeout: 1500,
    },
  };
}

export function securityConfig(env: NodeJS.ProcessEnv) {
  const secret = env.AUTH_SECRET;
  if (
    !secret ||
    !/^[a-f0-9]{64}$/.test(secret) ||
    (env.DATABASE_URL && secret === decodeURIComponent(databaseUrl(env.DATABASE_URL).password)) ||
    secret === env.POSTGRES_PASSWORD
  )
    throw Error('Invalid AUTH_SECRET');
  const production = env.NODE_ENV === 'production';
  const origins = env.CORS_ORIGINS ? env.CORS_ORIGINS.split(',').map((o) => o.trim()) : [];
  for (const origin of origins) {
    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      throw Error('Invalid CORS_ORIGINS');
    }
    if (
      url.origin !== origin ||
      !(
        url.protocol === 'https:' ||
        (!production &&
          url.protocol === 'http:' &&
          ['localhost', '127.0.0.1'].includes(url.hostname))
      )
    )
      throw Error('Invalid CORS_ORIGINS');
  }
  if (env.MAIL_TRANSPORT && env.MAIL_TRANSPORT !== 'smtp') throw Error('Invalid MAIL_TRANSPORT');
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASSWORD: pass, MAIL_FROM: from } = env;
  const smtp =
    host &&
    user &&
    pass &&
    from &&
    /^[a-z0-9.-]+$/i.test(host) &&
    /^[^\s<>@,]+@[^\s<>@,]+$/.test(from)
      ? { host, user, pass, from }
      : undefined;
  if ((production || host || user || pass || from) && !smtp)
    throw Error('Invalid SMTP configuration');
  return { secret, origins, smtp, production, trustProxy: production && env.TRUST_PROXY === '1' };
}
export type SecurityConfig = ReturnType<typeof securityConfig>;
