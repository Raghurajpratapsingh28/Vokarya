import { exerciseRecordings } from './recordings.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { test, after, before } from 'node:test';
import type { HTTPMethods } from 'fastify';
import { createApp } from '../src/app.ts';
import { securityConfig, loadConfig } from '../src/config.ts';
import { createTestMailbox } from '../src/auth/test-mail.ts';
import { createIdentity } from '../src/auth/identity.ts';
import { database, readiness } from '../src/db/client.ts';

const host = process.env.PGHOST;
if (process.env.NODE_ENV !== 'test' || !host?.startsWith('/tmp/pendant-'))
  throw Error('Use make integration');
const admin = database({ host, user: 'postgres', database: 'pendant', max: 1 });
const options = loadConfig(process.env).database;
const target = new URL(options.connectionString);
if (
  target.searchParams.get('host') !== host ||
  target.username !== 'pendant_api' ||
  target.pathname !== '/pendant'
)
  throw Error('Expected disposable runtime database');
const db = database(options);
const mail = createTestMailbox();
const config = securityConfig({ ...process.env, CORS_ORIGINS: 'https://app.example.invalid' });
const identity = createIdentity(db, config, mail);
const app = createApp(() => readiness(db), { db, config, identity });
before(async () => {
  await app.ready();
});
after(async () => {
  await app.close();
  await db.$disconnect();
  await admin.$disconnect();
});

async function request(
  method: HTTPMethods,
  path: string,
  status: number,
  token?: string,
  payload?: object,
  ip = '127.0.0.1',
) {
  const res = await app.inject({
    method,
    url: `/v1${path}`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    payload,
    remoteAddress: ip,
  });
  assert.equal(
    res.statusCode,
    status,
    `${method} ${path} status ${res.statusCode} expected ${status} (${res.json().error ?? 'unexpected success'})`,
  );
  if (status >= 400) assert.deepEqual(Object.keys(res.json()), ['error']);
  return res.json();
}
const send = async (email: string, ip?: string) => {
  await request('POST', '/auth/otp/request', 202, undefined, { email }, ip);
  const otp = mail.take(email.toLowerCase());
  assert.ok(otp);
  return otp;
};
const login = async (email: string, ip?: string): Promise<string> => {
  const otp = await send(email, ip);
  return (await request('POST', '/auth/otp/verify', 200, undefined, { email, otp }, ip)).token;
};

test('verified signup, signed authorization and immediate logout', async () => {
  const email = 'one@example.invalid';
  const token = await login(email);
  const me = await request('GET', '/me', 200, token);
  assert.equal(me.emailVerified, true);
  assert.equal(me.email, email);
  await request('GET', '/me', 401, token.split('.')[0]);
  await request('POST', '/auth/sign-out', 200, token);
  await request('GET', '/me', 401, token);
});

test('OTP hashes, expiry, resend cooldown, attempt cap, concurrent replay', async () => {
  const email = 'limits@example.invalid';
  const otp = await send(email);
  const initial = await admin.verifications.findFirstOrThrow();
  assert.ok(!initial.identifier.includes(email) && initial.value.split(':')[0]?.length === 64);
  assert.ok(initial.expires_at.getTime() <= Date.now() + 300000);
  await request(
    'POST',
    '/auth/otp/request',
    429,
    undefined,
    { email: email.toUpperCase() },
    '127.0.0.9',
  );
  assert.equal(mail.take(email), undefined);
  await admin.verifications.update({
    where: { id: initial.id },
    data: { expires_at: new Date(0) },
  });
  await request('POST', '/auth/otp/verify', 401, undefined, { email, otp });
  const other = 'attempts@example.invalid';
  const valid = await send(other);
  const wrong = valid === '00000000' ? '11111111' : '00000000';
  for (let i = 0; i < 3; i++)
    await request('POST', '/auth/otp/verify', 401, undefined, { email: other, otp: wrong });
  await request('POST', '/auth/otp/verify', 401, undefined, { email: other, otp: valid });
  const replay = 'replay@example.invalid';
  const code = await send(replay);
  const verify = async () =>
    (
      await app.inject({
        method: 'POST',
        url: '/v1/auth/otp/verify',
        payload: { email: replay, otp: code },
      })
    ).statusCode;
  assert.deepEqual((await Promise.all([verify(), verify()])).sort(), [200, 401]);
  assert.equal(await verify(), 401);
});

test('sign-in for existing users, refresh after update age, pagination and owner-only revocation', async () => {
  const email = 'alpha@example.invalid';
  const a = await login(email, '127.0.0.2');
  const b = await login('beta@example.invalid', '127.0.0.2');
  const first = (await request('GET', '/auth/sessions', 200, a)).items[0];
  await request('DELETE', `/auth/sessions/${first.id}`, 404, b);
  await admin.sessions.update({
    where: { id: first.id },
    data: { expires_at: new Date(Date.now() + 60000) },
  });
  const refreshed = await request('POST', '/auth/refresh', 200, a);
  assert.ok(Date.parse(refreshed.expiresAt) > Date.now() + 86400000);
  await admin.otp_limits.updateMany({ data: { last_sent: new Date(0) } });
  const second = await login(email, '127.0.0.2');
  const page1 = await request('GET', '/auth/sessions?limit=1', 200, second);
  assert.ok(page1.nextCursor);
  const page2 = await request(
    'GET',
    `/auth/sessions?limit=1&cursor=${page1.nextCursor}`,
    200,
    second,
  );
  assert.equal(page2.nextCursor, null);
  assert.equal(page2.items.length, 1);
  assert.ok(page1.items[0].id !== page2.items[0].id);
  assert.ok(!('token' in page2.items[0]));
  await request('DELETE', `/auth/sessions/${first.id}`, 200, second);
  await request('GET', '/me', 401, a);
  await request('GET', '/me', 200, second);
  const remaining = (await request('GET', '/auth/sessions', 200, second)).items[0].id;
  await admin.sessions.update({ where: { id: remaining }, data: { expires_at: new Date(0) } });
  await request('POST', '/auth/refresh', 401, second);
});

test('profile, consent, export and deletion isolate two accounts and require recent authentication', async () => {
  const a = await login('profile@example.invalid', '127.0.0.3');
  const b = await login('different@example.invalid', '127.0.0.3');
  const user = await request('PATCH', '/me', 200, a, { name: 'Test Person' });
  assert.equal(user.name, 'Test Person');
  assert.notEqual((await request('GET', '/me', 200, b)).name, user.name);
  const initial = await request('GET', '/settings', 200, a);
  assert.equal(initial.externalAiOptIn, false);
  assert.equal(initial.recordingAcknowledged, false);
  assert.equal(initial.timezone, 'Asia/Kolkata');
  const updated = await request('PATCH', '/settings', 200, a, {
    timezone: 'UTC',
    language: 'hi',
    recordingAcknowledged: true,
    externalAiOptIn: true,
    audioRetentionDays: 0,
    transcriptRetentionDays: 30,
  });
  assert.equal(updated.revision, initial.revision + 1);
  assert.equal(updated.externalAiOptIn, true);
  assert.deepEqual(await request('GET', '/settings', 200, b), initial);
  for (const payload of [
    {},
    { timezone: 'bad/zone' },
    { userId: user.id },
    { notifications: 'false' },
    { audioRetentionDays: -1 },
    { transcriptRetentionDays: 0 },
  ]) {
    await request('PATCH', '/settings', 400, b, payload);
  }
  await request('PATCH', '/me', 400, b, { name: 'new', userId: user.id });
  await request('GET', '/devices?limit=51', 400, a);
  await request('GET', `/devices?userId=${user.id}`, 400, b);
  await request('GET', '/devices/bad', 400, b);
  const job = await request('POST', '/exports', 202, a);
  assert.equal(job.id, (await request('POST', '/exports', 202, a)).id);
  await request('GET', `/exports/${job.id}`, 404, b);
  await request('GET', `/exports/${job.id}`, 200, a);
  await request('DELETE', '/account', 400, a, { confirm: false });
  const bSession = (await request('GET', '/auth/sessions', 200, b)).items[0].id;
  await admin.sessions.update({
    where: { id: bSession },
    data: { created_at: new Date(Date.now() - 3600000) },
  });
  await request('DELETE', '/account', 403, b, { confirm: true });
  await request('POST', '/exports', 403, b);
  await request('DELETE', '/account', 202, a, { confirm: true });
  await request('GET', '/me', 401, a);
  await request('GET', '/me', 200, b);
  assert.equal(await admin.deletion_requests.count({ where: { user_id: user.id } }), 1);
  assert.equal(await admin.sessions.count({ where: { user_id: user.id } }), 0);
  assert.equal(
    (await admin.export_requests.findUniqueOrThrow({ where: { id: job.id } })).status,
    'cancelled',
  );
});

test('proof of possession, expiry, status, revocation, stale challenges and transfer', async () => {
  const a = await login('owner@example.invalid', '127.0.0.4');
  const b = await login('other@example.invalid', '127.0.0.4');
  const hardwareId = randomUUID();
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pub = publicKey.export({ format: 'jwk' }).x;
  assert.ok(pub);
  await admin.hardware_keys.create({
    data: { hardware_id: hardwareId, public_key: Buffer.from(pub, 'base64url') },
  });
  const proof = async (token: string) => {
    const ch = await request('POST', '/devices/challenges', 200, token, { hardwareId });
    return {
      name: 'My pendant',
      approved: true,
      challengeId: ch.id,
      signature: sign(null, Buffer.from(ch.message), privateKey).toString('base64url'),
    };
  };
  const pair = (token: string, payload: object, status: number) =>
    request('POST', '/devices/pair', status, token, payload);
  await request('POST', '/devices/challenges', 404, a, { hardwareId: randomUUID() });
  const expired = await proof(a);
  await admin.pairing_challenges.update({
    where: { id: expired.challengeId },
    data: { expires_at: new Date(0) },
  });
  await pair(a, expired, 400);
  const bad = await proof(a);
  await pair(a, { ...bad, signature: Buffer.alloc(64).toString('base64url') }, 400);
  await pair(a, bad, 400);
  const approved = await proof(a);
  await pair(a, { ...approved, approved: false }, 400);
  await pair(b, approved, 400);
  const device = await pair(a, approved, 201);
  await pair(a, approved, 400);
  await pair(b, await proof(b), 409);
  const path = `/devices/${device.id}`;
  assert.equal((await request('GET', '/devices', 200, b)).items.length, 0);
  await request('GET', path, 404, b);
  await request('POST', `${path}/status`, 404, b, { batteryPercent: 90 });
  await request('POST', `${path}/revoke`, 404, b);
  await request('DELETE', path, 404, b);
  for (const payload of [
    { batteryPercent: 105 },
    { batteryPercent: '42' },
    { reportedRecording: 'on' },
    { userId: randomUUID() },
    { freeBytes: -1 },
    {},
  ]) {
    await request('POST', `${path}/status`, 400, a, payload);
  }
  const report = await request('POST', `${path}/status`, 200, a, {
    batteryPercent: 70,
    reportedRecording: 'paused',
    freeBytes: 1234,
    reportedConnection: 'connected',
  });
  assert.equal(report.freeBytes, 1234);
  assert.equal((await request('GET', path, 200, a)).reportedRecording, 'paused');
  await request('POST', `${path}/revoke`, 200, a);
  await request('POST', `${path}/status`, 404, a, { reportedRecording: 'recording' });
  await pair(b, await proof(b), 409);
  const stale = await proof(b);
  await request('DELETE', path, 200, a);
  await pair(b, stale, 400);
  const moved = await pair(b, await proof(b), 201);
  assert.notEqual(moved.id, device.id);
  assert.equal(moved.reportedRecording, null);
  await request('GET', path, 404, b);
  await request('GET', `/devices/${moved.id}`, 404, a);
  assert.equal((await request('GET', '/devices', 200, a)).items.length, 0);
});

test('every private operation requires a session, even before body validation', async () => {
  const spec = app.swagger();
  for (const [path, operations] of Object.entries(spec.paths ?? {})) {
    if (!path.startsWith('/v1/') || path.startsWith('/v1/auth/otp/')) continue;
    for (const method of Object.keys(operations ?? {})) {
      const res = await app.inject({
        method: method.toUpperCase() as HTTPMethods,
        url: path.replace('{id}', randomUUID()),
      });
      assert.equal(res.statusCode, 401, `${method} ${path}`);
    }
  }
});
test('IP throttling ignores spoofed forwarding headers, CORS is explicit and request IDs are server generated', async () => {
  const origin = 'https://app.example.invalid';
  const allowed = await app.inject({
    url: '/health/live',
    headers: { origin, 'x-request-id': 'untrusted' },
  });
  assert.equal(allowed.headers['access-control-allow-origin'], origin);
  assert.equal(allowed.headers['x-content-type-options'], 'nosniff');
  assert.ok(allowed.headers['x-request-id'] && allowed.headers['x-request-id'] !== 'untrusted');
  const denied = await app.inject({
    url: '/v1/me',
    headers: { origin: 'https://other.example.invalid' },
  });
  assert.equal(denied.statusCode, 403);
  const first = await app.inject({
    url: '/v1/auth/otp/request',
    method: 'POST',
    remoteAddress: '127.0.1.1',
    payload: { email: 'throttle@example.invalid' },
  });
  assert.equal(first.statusCode, 202);
  for (let i = 0; i < 10; i++) {
    const res = await app.inject({
      url: '/v1/auth/otp/request',
      method: 'POST',
      remoteAddress: '127.0.1.1',
      headers: { 'x-forwarded-for': `192.0.2.${i}` },
      payload: { email: 'malformed' },
    });
    assert.equal(res.statusCode, i === 9 ? 429 : 400);
  }
});

test('missing SMTP has no fallback, SMTP production cannot attach test adapter', async () => {
  const disabled = createIdentity(db, config);
  await assert.rejects(disabled.send('disabled@example.invalid'), /mail_unavailable/);
  assert.throws(
    () => createIdentity(db, { ...config, production: true }, mail),
    /Test mail disabled/,
  );
});

test('delivery quota survives new requests and IP changes', async () => {
  const email = 'quota@example.invalid';
  for (let i = 0; i < 5; i++) {
    await send(email, '127.0.2.1');
    await admin.otp_limits.updateMany({ data: { last_sent: new Date(Date.now() - 65000) } });
  }
  await request('POST', '/auth/otp/request', 429, undefined, { email }, '127.0.2.2');
});
test('real HTTP smoke using application readiness and private runtime role', async () => {
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  const { stdout } = await promisify(execFile)(process.execPath, ['scripts/smoke.mjs'], {
    env: { API_PORT: new URL(url).port },
  });
  assert.match(stdout, /live 200 ok/);
  assert.match(stdout, /ready 200 ready/);
});

test('recording smoke from authenticated upload to durable PostgreSQL job', async (t) => {
  const owner = await login('upload@example.invalid', '127.0.0.21');
  const other = await login('isolated@example.invalid', '127.0.0.21');
  await exerciseRecordings(t, { db, identity, config }, admin, `${host}/clips`, owner, other);
});
