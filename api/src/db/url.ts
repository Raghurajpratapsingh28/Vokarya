import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Run from the project root. Process and Compose values take precedence.
// Return only selected keys instead of importing bootstrap credentials into process.env.
export function readEnvironment(keys: string[], env = process.env) {
  let file: Record<string, string | undefined> = {};
  try {
    if (keys.some((key) => env[key] === undefined)) file = parseEnv(readFileSync('.env', 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return Object.fromEntries(keys.map((key) => [key, env[key] ?? file[key]]));
}

export class DatabaseConfigError extends Error {}

export function databaseUrl(value: string | undefined) {
  try {
    if (!value || /\s/.test(value)) throw Error();
    const url = new URL(value);
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.username ||
      !url.hostname ||
      url.hostname.includes('%') ||
      url.port === '0' ||
      !/^\/[^/]+$/.test(url.pathname) ||
      decodeURI(url.pathname) !== decodeURIComponent(url.pathname) ||
      url.hash
    )
      throw Error();
    for (const part of [url.username, url.password, url.pathname]) {
      if (Array.from(decodeURIComponent(part)).some((c) => c.charCodeAt(0) < 32)) throw Error();
    }
    // Do not let query parameters change the target or override the bounded pool.
    for (const key of url.searchParams.keys()) {
      if (
        url.searchParams.getAll(key).length !== 1 ||
        ![
          'schema',
          'host',
          'sslmode',
          'sslrootcert',
          'sslcert',
          'sslkey',
          'application_name',
          'channel_binding',
          'connection_limit',
          'pool_timeout',
          'connect_timeout',
          'pgbouncer',
        ].includes(key)
      )
        throw Error();
    }
    const params = url.searchParams;
    if (params.has('schema') && params.get('schema') !== 'public') throw Error();
    if (params.has('host') && !params.get('host')?.startsWith('/')) throw Error();
    if (
      params.has('channel_binding') &&
      !['disable', 'prefer', 'require'].includes(params.get('channel_binding') ?? '')
    )
      throw Error();
    if (
      params.has('sslmode') &&
      !['disable', 'prefer', 'require', 'verify-ca', 'verify-full'].includes(
        params.get('sslmode') ?? '',
      )
    )
      throw Error();
    // An omitted port must not make pg select a different server via PGPORT.
    if (!url.port) url.port = '5432';
    return url;
  } catch {
    throw new DatabaseConfigError('Invalid DATABASE_URL');
  }
}
