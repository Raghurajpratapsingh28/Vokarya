import { soak, databaseBytes } from './soak.ts';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { request as http } from 'node:http';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import contract from '../../contracts/jobs.json' with { type: 'json' };
import { chunkLimit } from '../../contracts/schema.ts';
import { createApp, type Services } from '../src/app.ts';
import { metrics } from '../src/recordings/maintenance.ts';
import { reconcile } from '../src/recordings/service.ts';
import { privateVolume } from '../src/recordings/volume.ts';
import { checkContracts } from './contracts.ts';

// Deterministic silence in memory. No customer files or media decoder.
export function fixture(ms: number, pcm = true) {
  const samples = 16 * ms;
  const width = pcm ? 2 : 1;
  const index = pcm ? 36 : 50;
  const bytes = Buffer.alloc(index + 8 + samples * width);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(pcm ? 16 : 18, 16);
  bytes.writeUInt16LE(pcm ? 1 : 7, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24);
  bytes.writeUInt32LE(16000 * width, 28);
  bytes.writeUInt16LE(width, 32);
  bytes.writeUInt16LE(8 * width, 34);
  if (!pcm) {
    bytes.write('fact', 38);
    bytes.writeUInt32LE(4, 42);
    bytes.writeUInt32LE(samples, 46);
    bytes.fill(255, 58);
  }
  bytes.write('data', index);
  bytes.writeUInt32LE(samples * width, index + 4);
  return bytes;
}
const sum = (data: Buffer) => createHash('sha256').update(data).digest('hex');

export async function exerciseRecordings(
  t: TestContext,
  services: Services,
  admin: PrismaClient,
  root: string,
  token: string,
  other: string,
) {
  await mkdir(root, { mode: 0o700 });
  const volume = privateVolume(root);
  const storage = { ...volume };
  const limits = { quotaBytes: 100000000, maxActive: 100, maxOpen: 20 };
  const app = createApp(async () => {}, { ...services, storage, limits });
  checkContracts(app);
  t.after(() => app.close());
  const base = await app.listen({ host: '127.0.0.1', port: 0 });
  const auth = (session: string) => ({ authorization: `Bearer ${session}` });
  const user_id = (
    (await (await fetch(`${base}/v1/me`, { headers: auth(token) })).json()) as { id: string }
  ).id;
  const hardware_id = randomUUID();
  await admin.hardware_keys.create({ data: { hardware_id, public_key: Buffer.alloc(32) } });
  const device = await admin.devices.create({ data: { user_id, hardware_id, name: 'test' } });
  const data = fixture(5000);
  const meta = {
    deviceId: device.id,
    sessionId: randomUUID(),
    clipId: randomUUID(),
    sequence: 2,
    captureStartAt: '2025-02-28T19:00:00Z',
    captureTimezone: 'Asia/Kolkata',
    codec: 'pcm_s16le',
    sizeBytes: data.length,
    durationMs: 5000,
    sha256: sum(data),
  };
  const endpoint = `${base}/v1/recordings`;
  async function call(
    method: string,
    path: string,
    status: number,
    body?: object,
    session = token,
  ) {
    const binary = Buffer.isBuffer(body);
    const response = await fetch(endpoint + path, {
      method,
      headers: {
        ...auth(session),
        ...(body
          ? { 'content-type': binary ? 'application/octet-stream' : 'application/json' }
          : {}),
      },
      body: binary ? new Uint8Array(body) : body ? JSON.stringify(body) : undefined,
    });
    const value = (await response.json()) as {
      id: string;
      uploadedBytes: number;
      ingestion: string;
      transcription: string;
      aiProcessing: string;
      localDate: string;
      error?: string;
      items: { id: string }[];
      nextCursor: string;
    };
    assert.equal(
      response.status,
      status,
      `${method} expected ${status} got ${response.status} ${value.error ?? ''}`,
    );
    assert(!('storageKey' in value || 'storage_key' in value || 'user_id' in value));
    return value;
  }
  const start = (patch: object = {}, status = 202) =>
    call('POST', '', status, { ...meta, ...patch });
  const write = (id: string, buf: Buffer, offset = 0, status = 202, session = token) =>
    call('PUT', `/${id}/bytes?offset=${offset}`, status, buf, session);
  const finalize = (id: string, status = 200) => call('POST', `/${id}/finalize`, status);
  const path = (id: string) => join(root, user_id, `${id}.wav`);
  const db = services.db;
  await t.test('owner, consent, input, quota and free-space checks', async () => {
    await start({}, 403);
    await call('POST', '', 404, meta, other);
    await admin.user_settings.update({
      where: { user_id },
      data: { recording_acknowledged: true },
    });
    for (const patch of [
      { clipId: '../../escape' },
      { filename: '../../x' },
      { codec: 'mp3' },
      { sizeBytes: 9600045 },
      { captureStartAt: '2099-10-20T00:00:00Z' },
      { captureTimezone: 'Mars/Olympus' },
      { durationMs: 500000 },
      { sequence: -1 },
      { sizeBytes: 45 },
    ]) {
      await start(patch, 400);
    }
    limits.quotaBytes = 100;
    await start({}, 429);
    limits.quotaBytes = 100000000;
    storage.admit = privateVolume(root, Number.MAX_SAFE_INTEGER).admit;
    await start({}, 503);
    storage.admit = volume.admit;
    assert.equal(await admin.recordings.count({ where: { user_id } }), 0);
  });
  // scripts/integration.py supplies only explicitly authorized local test files.
  if (process.env.PENDANT_SPEECH_SAMPLES) {
    const before = await databaseBytes(admin);
    const samples: string[] = JSON.parse(process.env.PENDANT_SPEECH_SAMPLES);
    for (const [sequence, sample] of samples.entries()) {
      const bytes = await readFile(sample);
      const pcm = bytes.readUInt16LE(20) === 1;
      const clip = await start({
        clipId: randomUUID(),
        sequence,
        sha256: sum(bytes),
        sizeBytes: bytes.length,
        codec: pcm ? 'pcm_s16le' : 'mulaw',
        captureStartAt: new Date(Date.parse(meta.captureStartAt) + sequence * 300000).toISOString(),
        durationMs: (bytes.length - (pcm ? 44 : 58)) / (pcm ? 32 : 16),
      });
      for (let offset = 0; offset < bytes.length; offset += chunkLimit) {
        await write(clip.id, bytes.subarray(offset, offset + chunkLimit), offset);
      }
      assert.equal((await finalize(clip.id)).transcription, 'queued');
    }
    if (process.env.PENDANT_SOAK) await soak(admin, base, token, before);
    return;
  }
  const [a, b] = await Promise.all([start(), start()]);
  const id = a.id;
  assert.equal(id, b.id);
  assert.equal(a.ingestion, 'uploading');
  assert.equal(a.localDate, '2025-03-01');
  await t.test(
    'interrupted HTTP request, resumable chunks, conflicts and simultaneous finalization',
    async () => {
      await write(id, data, 0, 404, other);
      await call('POST', `/${id}/finalize`, 404, undefined, other);
      await write(id, Buffer.alloc(1048577), 0, 413);
      await write(id, data, 10, 409);
      await finalize(id, 409);
      await new Promise<void>((resolve) => {
        const r = http(`${endpoint}/${id}/bytes?offset=0`, {
          method: 'PUT',
          headers: {
            ...auth(token),
            'Content-Type': 'application/octet-stream',
            'Content-Length': data.length,
          },
        });
        r.on('error', () => {});
        r.on('close', resolve);
        r.write(data.subarray(0, 100));
        setTimeout(() => r.destroy(), 60);
      });
      assert.equal((await start()).uploadedBytes, 0);
      const head = data.subarray(0, 65536);
      await Promise.all([write(id, head), write(id, head)]);
      assert.equal((await start()).uploadedBytes, head.length);
      await write(id, Buffer.alloc(head.length), 0, 409);
      await finalize(id, 409);
      await write(id, data.subarray(head.length), head.length);
      const [x, y] = await Promise.all([finalize(id), finalize(id)]);
      assert.equal(x.id, y.id);
      assert.equal(x.ingestion, 'stored');
      assert.equal(x.transcription, 'queued');
      assert.equal(x.aiProcessing, 'not_requested');
      assert(contract['x-transitions'].queued.includes('running'));
      assert.equal((await start({}, 200)).id, id);
      await start({ sequence: 9 }, 409);
      await start({ sha256: 'a'.repeat(64) }, 409);
      assert.equal(await admin.recordings.count({ where: { user_id } }), 1);
      assert.equal(await admin.jobs.count({ where: { user_id, target_id: id } }), 1);
      assert.equal(sum(await readFile(path(id))), meta.sha256);
      const m = await metrics(db, volume);
      assert.equal(m.pending, 1);
      assert(m.usedBytes > 0 && m.oldest_seconds !== undefined);
    },
  );
  await t.test('malformed media and digest failures never enqueue', async () => {
    for (const broken of ['signature', 'rate', 'checksum']) {
      const buf = Buffer.from(data);
      if (broken === 'signature') buf.write('PK!!');
      if (broken === 'rate') buf.writeUInt32LE(48000, 24);
      if (broken === 'checksum') buf.writeUInt8(1, 100);
      const input = {
        clipId: randomUUID(),
        sha256: broken === 'checksum' ? meta.sha256 : sum(buf),
      };
      const row = await start(input);
      await write(row.id, buf);
      await finalize(row.id, broken === 'checksum' ? 422 : 415);
      assert.equal((await start(input)).uploadedBytes, 0);
      assert.equal(await admin.jobs.count({ where: { target_id: row.id } }), 0);
      await call('DELETE', `/${row.id}`, 200);
    }
    await reconcile(db, volume);
  });
  await t.test('out-of-order compressed clip, capture timeline and owner isolation', async () => {
    const compressed = fixture(60000, false);
    const earlier = await start({
      clipId: randomUUID(),
      sequence: 1,
      codec: 'mulaw',
      durationMs: 60000,
      sizeBytes: compressed.length,
      sha256: sum(compressed),
      captureStartAt: '2025-02-28T18:00:00Z',
    });
    assert.equal(earlier.localDate, '2025-02-28');
    await write(earlier.id, compressed);
    await finalize(earlier.id);
    const page = await call('GET', '?limit=1', 200);
    assert.equal(page.items[0]?.id, id);
    assert.equal(
      (await call('GET', `?limit=1&cursor=${page.nextCursor}`, 200)).items[0]?.id,
      earlier.id,
    );
    assert.equal((await call('GET', '', 200, undefined, other)).items.length, 0);
    for (const [method, suffix] of [
      ['GET', ''],
      ['GET', '/status'],
      ['DELETE', ''],
      ['POST', '/retry'],
    ] as const)
      await call(method, `/${id}${suffix}`, 404, undefined, other);
    await call('GET', `?cursor=${id}`, 404, undefined, other);
  });
  await t.test('storage failure, symlink protection and stale partial cleanup', async () => {
    const input = { clipId: randomUUID() };
    const row = await start(input);
    const temp = `${path(row.id)}.part`;
    await symlink(path(id), temp);
    await write(row.id, data, 0, 503);
    await unlink(temp);
    assert.equal(sum(await readFile(path(id))), meta.sha256);
    await write(row.id, data.subarray(0, 65536));
    await unlink(temp);
    assert.equal((await start(input)).uploadedBytes, 0);
    await write(row.id, data.subarray(0, 65536));
    assert.equal(await reconcile(db, volume, Date.now() + 90000000), 0);
    await assert.rejects(stat(temp));
    assert.equal((await start(input)).uploadedBytes, 0);
    await call('DELETE', `/${row.id}`, 200);
    await assert.rejects(
      volume.remove({
        ...(await admin.recordings.findUniqueOrThrow({ where: { id } })),
        storage_key: '../../bad',
      }),
    );
  });
  await t.test(
    'DB rollback after rename, restart, reconciliation, corruption and lost file',
    async () => {
      const input = { clipId: randomUUID() };
      const row = await start(input);
      await write(row.id, data);
      await admin.$executeRaw`REVOKE INSERT (user_id,type,target_id,idempotency_key,next_run_at) ON jobs FROM pendant_api`;
      try {
        await finalize(row.id, 503);
      } finally {
        await admin.$executeRaw`GRANT INSERT (user_id,type,target_id,idempotency_key,next_run_at) ON jobs TO pendant_api`;
      }
      assert.equal(await admin.jobs.count({ where: { target_id: row.id } }), 0);
      assert.equal(sum(await readFile(path(row.id))), meta.sha256);
      assert.equal(await reconcile(db, privateVolume(root), Date.now() + 70000), 0);
      assert.equal((await start(input, 200)).id, row.id);
      assert.equal(await admin.jobs.count({ where: { target_id: row.id } }), 1);
      await writeFile(path(row.id), Buffer.alloc(data.length));
      await finalize(row.id, 503);
      await unlink(path(row.id));
      await start(input, 503);
      await call('GET', `/${row.id}/status`, 503);
      await call('DELETE', `/${row.id}`, 200);
    },
  );
  await t.test('five-minute compressed clip survives an uncommitted partial tail', async () => {
    const compressed = fixture(300000, false);
    const row = await start({
      clipId: randomUUID(),
      codec: 'mulaw',
      durationMs: 300000,
      sizeBytes: compressed.length,
      sha256: sum(compressed),
    });
    const step = 1048576;
    const original = storage.write;
    storage.write = async (...args) => {
      await original(...args);
      throw Error('simulated loss after sync');
    };
    try {
      await write(row.id, compressed.subarray(0, step), 0, 503);
    } finally {
      storage.write = original;
    }
    assert.equal((await call('GET', `/${row.id}/status`, 200)).uploadedBytes, 0);
    for (let offset = 0; offset < compressed.length; offset += step)
      await write(row.id, compressed.subarray(offset, offset + step), offset);
    assert.equal((await finalize(row.id)).transcription, 'queued');
    await call('DELETE', `/${row.id}`, 200);
  });
  await t.test('bounded retry, cancel running lease, delete and revoke', async () => {
    const retry = `/${id}/retry`;
    await call('POST', retry, 409);
    const where = { user_id, target_id: id };
    await admin.jobs.updateMany({ where, data: { status: 'failed', attempts: 4 } });
    assert.equal((await metrics(db, storage)).failed, 1);
    assert.equal((await call('POST', retry, 200)).transcription, 'queued');
    await admin.jobs.updateMany({ where, data: { status: 'failed', attempts: 4 } });
    await call('POST', retry, 409);
    await admin.jobs.updateMany({
      where,
      data: {
        status: 'running',
        lease_token: randomUUID(),
        lease_until: new Date(Date.now() + 60000),
      },
    });
    await call('DELETE', `/${id}`, 200);
    assert.equal((await admin.jobs.findFirstOrThrow({ where })).status, 'cancelled');
    await call('GET', `/${id}`, 404);
    await start({}, 409);
    assert.equal(await reconcile(db, volume), 0);
    await assert.rejects(stat(path(id)));
    const revoke = await fetch(`${base}/v1/devices/${device.id}/revoke`, {
      method: 'POST',
      headers: auth(token),
    });
    assert.equal(revoke.status, 200);
    await start({ clipId: randomUUID() }, 404);
    const deletion = await fetch(`${base}/v1/account`, {
      method: 'DELETE',
      headers: { ...auth(token), 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(deletion.status, 202);
    assert.equal(
      await admin.jobs.count({ where: { user_id, status: { in: ['queued', 'running'] } } }),
      0,
    );
    assert.equal(await reconcile(db, volume), 0);
    assert.equal(await admin.recordings.count({ where: { user_id, purged_at: null } }), 0);
  });
}
