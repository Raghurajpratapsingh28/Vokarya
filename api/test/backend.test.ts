import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { createTestMailbox } from '../src/auth/test-mail.ts';
import { loadConfig, securityConfig } from '../src/config.ts';
import { instant } from '../src/memory/common.ts';
import { notificationAdapter, relayAddressAllowed } from '../src/memory/reminders.ts';

const valid = { DATABASE_URL: 'postgresql://pendant_api@db:5432/pendant' };
test('defaults are loopback and a small non-admin pool', () => {
  const config = loadConfig(valid);
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, 3000);
  assert.equal(config.database.connectionString, valid.DATABASE_URL);
  assert.equal(config.database.max, 3);
  assert.equal(
    loadConfig({ DATABASE_URL: 'postgres://user@localhost/db', PGPORT: '1234' }).database
      .connectionString,
    'postgres://user@localhost:5432/db',
  );
});
test('rejects invalid config without exposing values', () => {
  assert.throws(() => loadConfig({}), /DATABASE_URL/);
  for (const bad of [
    { HOST: '::' },
    { NODE_ENV: 'prod' },
    ...[
      '',
      'sensitive',
      'https://user@host/db',
      'postgres://user@host',
      'postgres://user@host/db?schema=wrong',
      'postgres://user@host/db?user=other',
      'postgres://user@host/db?max=999',
      'postgres://user@host/db?host=elsewhere',
      'postgres://user@host:0/test',
      'postgres://user@host/db%2Fother',
      'postgres://user@host/db?schema=public&schema=other',
      'postgres://user@host/db?sslmode=invalid',
      'postgres://user@host/db?channel_binding=invalid',
    ].map((DATABASE_URL) => ({ DATABASE_URL })),
    ...['', '-1', '0', '65536', '1e3', '3.5'].map((PORT) => ({ PORT })),
  ]) {
    assert.throws(() => loadConfig({ ...valid, ...bad }), /^Error: Invalid [A-Z_]+$/);
  }
});
test('liveness never calls the database, readiness recovers without restart', async (t) => {
  let probes = 0;
  const app = createApp(async () => {
    if (++probes === 1) throw new Error('private details');
  });
  t.after(() => app.close());
  const live = await app.inject('/health/live');
  assert.equal(live.statusCode, 200);
  assert.deepEqual(live.json(), { status: 'ok' });
  assert.equal(probes, 0);
  const failed = await app.inject('/health/ready');
  assert.equal(failed.statusCode, 503);
  assert.deepEqual(failed.json(), { status: 'unavailable' });
  assert.equal(failed.headers['cache-control'], 'no-store');
  const ready = await app.inject('/health/ready');
  assert.equal(ready.statusCode, 200);
  assert.deepEqual(ready.json(), { status: 'ready' });
});
test('unimplemented routes are closed and do not echo the URL', async (t) => {
  const app = createApp(async () => {});
  t.after(() => app.close());
  const response = await app.inject('/v1/devices?token=private');
  assert.equal(response.statusCode, 404);
  assert.deepEqual(response.json(), { error: 'not_found' });
});
test('test-only mail adapter captures one latest message per address', async () => {
  const mode = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.throws(createTestMailbox);
    process.env.NODE_ENV = 'test';
    const mailbox = createTestMailbox();
    await mailbox.sendVerificationOTP({ email: 'demo@example.invalid', otp: '123456' });
    assert.equal(mailbox.take('other@example.invalid'), undefined);
    assert.equal(mailbox.take('demo@example.invalid'), '123456');
    assert.equal(mailbox.take('demo@example.invalid'), undefined);
  } finally {
    if (mode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = mode;
  }
});

test('production refuses missing SMTP, shared secrets and test mail configuration', () => {
  const base = { AUTH_SECRET: 'b'.repeat(64), NODE_ENV: 'production' };
  const smtp = {
    SMTP_HOST: 'mail.example.invalid',
    MAIL_FROM: 'otp@example.invalid',
    SMTP_PASSWORD: 'dummy',
    SMTP_USER: 'dummy',
  };
  assert.throws(() => securityConfig(base));
  assert.throws(() => securityConfig({ ...base, ...smtp, MAIL_TRANSPORT: 'memory' }));
  assert.throws(() =>
    securityConfig({
      ...base,
      ...smtp,
      DATABASE_URL: `postgres://test:${base.AUTH_SECRET}@localhost/data`,
    }),
  );
  assert.throws(() => securityConfig({ ...base, ...smtp, CORS_ORIGINS: '*' }));
  assert.throws(() =>
    securityConfig({ ...base, ...smtp, CORS_ORIGINS: 'http://app.example.invalid' }),
  );
  assert.deepEqual(securityConfig({ ...base, ...smtp, CORS_ORIGINS: '' }).origins, []);
});

test('DATABASE_URL preserves encoded credentials, database, port and TLS options', () => {
  const DATABASE_URL =
    'postgresql://api:p%40ss%3A%23@db.example.invalid:6543/journal?sslmode=require&schema=public';
  const config = loadConfig({ DATABASE_URL, PGHOST: 'ignored' });
  assert.equal(config.database.connectionString, DATABASE_URL);
  assert.equal(config.database.max, 3);
  assert.equal(config.database.statement_timeout, 1500);
});

test('a relay requires an explicit switch and a configured HTTPS provider', () => {
  assert.equal(notificationAdapter({}), undefined);
  assert.throws(() => notificationAdapter({ NOTIFICATION_RELAY_ENABLED: 'true' }));
  assert.throws(() =>
    notificationAdapter({
      NOTIFICATION_RELAY_ENABLED: 'true',
      NOTIFICATION_RELAY_URL: 'http://example.invalid',
    }),
  );
});
test('reject DST gaps and folds and preserve non-hour offsets', () => {
  assert.throws(() => instant('2026-03-08', '02:30', 'America/New_York'));
  assert.throws(() => instant('2026-11-01', '01:30', 'America/New_York'));
  assert.equal(
    instant('2026-01-01', '00:00', 'Asia/Kathmandu').toISOString(),
    '2025-12-31T18:15:00.000Z',
  );
});

test('relay refuses internal addresses, literal hosts and non-TLS destinations', () => {
  for (const ip of [
    '0.0.0.0',
    '127.0.0.1',
    '169.254.169.254',
    '192.168.1.1',
    '172.17.0.1',
    '10.0.0.1',
    '100.64.0.2',
    '::1',
    '::ffff:127.0.0.1',
    '255.255.255.255',
  ])
    assert.equal(relayAddressAllowed(ip), false);
  assert.equal(relayAddressAllowed('1.1.1.1'), true);
  for (const value of [
    'http://push.example.com',
    'https://127.0.0.1',
    'https://[::1]',
    'https://push.example.com:9443',
    'https://user@push.example.com',
    'https://push.example.com/?key=1',
  ]) {
    assert.throws(() =>
      notificationAdapter({
        NOTIFICATION_RELAY_ENABLED: 'true',
        NOTIFICATION_RELAY_URL: value,
        NOTIFICATION_RELAY_KEY: 'x'.repeat(32),
      }),
    );
  }
});
