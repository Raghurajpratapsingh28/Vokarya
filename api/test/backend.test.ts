import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig, securityConfig } from '../src/config.ts';
import { createTestMailbox } from '../src/auth/test-mail.ts';

const valid = { API_DB_PASSWORD: 'a'.repeat(64) };
test('defaults are loopback and a small non-admin pool', () => {
  const config = loadConfig(valid);
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, 3000);
  assert.equal(config.database.user, 'pendant_api');
  assert.equal(config.database.max, 3);
});
test('rejects invalid config without exposing values', () => {
  assert.throws(() => loadConfig({}), /API_DB_PASSWORD/);
  for (const bad of [
    { HOST: '::' },
    { NODE_ENV: 'prod' },
    { PGHOST: 'http://test' },
    { API_DB_PASSWORD: 'sensitive' },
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
  assert.throws(() => securityConfig({ ...base, ...smtp, API_DB_PASSWORD: base.AUTH_SECRET }));
  assert.throws(() => securityConfig({ ...base, ...smtp, CORS_ORIGINS: '*' }));
  assert.throws(() =>
    securityConfig({ ...base, ...smtp, CORS_ORIGINS: 'http://app.example.invalid' }),
  );
  assert.deepEqual(securityConfig({ ...base, ...smtp, CORS_ORIGINS: '' }).origins, []);
});
