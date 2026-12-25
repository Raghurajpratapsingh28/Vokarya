import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, stat } from 'node:fs/promises';
import type { TestContext } from 'node:test';
import { promisify } from 'node:util';
import type { PrismaClient } from '@prisma/client';
import type { HTTPMethods } from 'fastify';
import { createApp, type Services } from '../src/app.ts';
import { shift } from '../src/memory/common.ts';
import { expire, finishCleanup } from '../src/memory/lifecycle.ts';
import { deliver, type NotificationAdapter } from '../src/memory/reminders.ts';
import { reconcile } from '../src/recordings/service.ts';
import { privateVolume } from '../src/recordings/volume.ts';
import { checkContracts } from './contracts.ts';
import { fixture } from './recordings.ts';

class TestInbox implements NotificationAdapter {
  ids = new Set<string>();
  async send(notice: Parameters<NotificationAdapter['send']>[0]) {
    assert.equal(notice.message, 'You have a task reminder.');
    assert.ok(!this.ids.has(notice.id));
    this.ids.add(notice.id);
  }
}

export async function exerciseCompanion(
  t: TestContext,
  services: Services,
  admin: PrismaClient,
  a: string,
  b: string,
) {
  const { db } = services;
  const root = `${process.env.PGHOST}/memory`;
  await mkdir(root, { mode: 0o700 });
  const storage = privateVolume(root);
  const app = createApp(async () => {}, { ...services, storage });
  checkContracts(app);
  t.after(() => app.close());
  let ownerAddress = '127.0.6.3';
  const send = async (
    method: HTTPMethods,
    path: string,
    expected = 200,
    payload?: object,
    token = a,
  ) => {
    const res = await app.inject({
      url: `/v1${path}`,
      method,
      payload,
      remoteAddress: token === a ? ownerAddress : '127.0.6.4',
      headers: {
        authorization: `Bearer ${token}`,
        ...(Buffer.isBuffer(payload) ? { 'content-type': 'application/octet-stream' } : {}),
      },
    });
    assert.equal(
      res.statusCode,
      expected,
      `${method} ${path.split('?')[0]} received ${res.statusCode} expected ${expected}`,
    );
    if (res.headers['content-type']?.toString().includes('markdown')) return res.body;
    return res.json();
  };
  const get = (p: string, code = 200, who = a) => send('GET', p, code, undefined, who);
  const patch = (p: string, data: object, code = 200, who = a) => send('PATCH', p, code, data, who);
  const post = (p: string, data?: object, code = 200, who = a) => send('POST', p, code, data, who);
  const del = (p: string, code = 200, who = a) => send('DELETE', p, code, undefined, who);
  const user_id = (await get('/me')).id;
  const run = async () => {
    try {
      await promisify(execFile)(
        String(process.env.PENDANT_PYTHON),
        ['-m', 'tests.companion', user_id],
        { cwd: 'worker' },
      );
    } catch {
      throw new Error('Isolated worker test failed');
    }
  };
  const timezone = 'Asia/Kolkata';
  await patch('/settings', {
    recordingAcknowledged: true,
    externalAiOptIn: true,
    notifications: true,
  });
  const hardware_id = randomUUID();
  await admin.hardware_keys.create({ data: { hardware_id, public_key: randomBytes(32) } });
  const device = await admin.devices.create({ data: { hardware_id, user_id, name: 'test' } });
  const day = '2025-01-01';
  const upload = async (date: string, sessionId = randomUUID()) => {
    const audio = fixture(1000);
    audio.writeInt16LE(100, 80);
    const r = await post(
      '/recordings',
      {
        deviceId: device.id,
        clipId: randomUUID(),
        sessionId,
        sequence: 1,
        captureStartAt: `${date}T08:00:00Z`,
        captureTimezone: timezone,
        durationMs: 1000,
        codec: 'pcm_s16le',
        sizeBytes: audio.length,
        sha256: createHash('sha256').update(audio).digest('hex'),
      },
      202,
    );
    await send('PUT', `/recordings/${r.id}/bytes?offset=0`, 202, audio);
    return (await post(`/recordings/${r.id}/finalize`)).id;
  };
  const rid = await upload(day),
    second = await upload(shift(day, 1));
  assert.equal((await get('/today')).sync.transcribing, 2);
  await run();
  const range = `?from=${day}&to=${day}`;
  const recs = await get(`/recordings${range}`);
  assert.equal(recs.items.length, 1);
  assert.equal(recs.items[0].aiProcessing, 'succeeded');
  const first = await get('/conversations?limit=1');
  const next = await get(`/conversations?limit=1&cursor=${first.nextCursor}`);
  assert.notEqual(first.items[0].id, next.items[0].id);
  const cid = next.items[0].id,
    conv = `/conversations/${cid}`;
  assert.equal((await get(`/conversations${range}`)).items[0].id, cid);
  await get('/conversations?from=2025-01-02&to=2025-01-01', 400);
  await get(conv, 404, b);
  await del(conv, 404, b);
  const detail = await get(conv);
  assert.equal(detail.sources[0].recordingId, rid);
  const tr = await get(`/recordings/${rid}/transcript`);
  assert.equal(tr.segments[0].startMs, 100);
  await get(`${conv}/transcript`, 404, b);
  assert.equal((await get(`${conv}/transcript`)).items[0].segments[0].id, tr.segments[0].id);
  const change = { version: detail.titleVersion, title: 'Project Zephyr' };
  await patch(conv, change, 404, b);
  await patch(conv, change);
  await patch(conv, change, 409);
  await post(`${conv}/reprocess`, { version: detail.version }, 404, b);
  const journal = `/journals/${day}`;
  assert.equal((await get(`/journals${range}`)).items.length, 1);
  const page = await get(journal);
  assert.equal(page.state, 'ready');
  assert.ok(page.hours.length);
  const edit = { version: page.version, text: 'Personal Zephyr' };
  await patch(journal, edit, 404, b);
  await patch(journal, edit);
  await patch(journal, edit, 409);
  const point = (await get(`/points${range}`)).items[0];
  assert.equal(point.recordingId, rid);
  const pin = { bookmarked: true, text: 'Highlight Zephyr', version: point.version };
  const pointPath = `/points/${point.id}`;
  await patch(pointPath, pin, 404, b);
  await del(pointPath, 404, b);
  await patch(pointPath, pin);
  await patch(pointPath, pin, 409);
  assert.equal((await get('/points?bookmarked=true')).items.length, 1);
  assert.equal((await get('/points', 200, b)).items.length, 0);
  const task = (await get('/tasks?filter=candidates')).items.find(
    (item: { sourceSegmentId: string }) => item.sourceSegmentId === tr.segments[0].id,
  );
  const taskPath = `/tasks/${task.id}`;
  const reminder = `${taskPath}/reminders`;
  const alarm = { timezone, scheduledAt: new Date(Date.now() + 3600000).toISOString() };
  const confirm = { status: 'confirmed', version: task.version, title: 'Reviewed task' };
  await post(reminder, alarm, 409);
  await post(reminder, alarm, 404, b);
  await patch(taskPath, confirm, 404, b);
  await del(taskPath, 404, b);
  await get(taskPath, 404, b);
  await patch(taskPath, confirm);
  await patch(taskPath, confirm, 409);
  const r = await post(reminder, alarm);
  assert.equal((await post(reminder, alarm)).id, r.id);
  const later = {
    timezone,
    scheduledAt: new Date(Date.now() + 7200000).toISOString(),
    version: r.version,
  };
  await patch(`/reminders/${r.id}`, later, 404, b);
  await del(`/reminders/${r.id}`, 404, b);
  const alarm2 = await patch(`/reminders/${r.id}`, later);
  assert.equal((await get('/reminders?status=scheduled')).items.length, 1);
  assert.equal((await get('/reminders', 200, b)).items.length, 0);
  await del(`/reminders/${alarm2.id}`);
  await post(reminder, alarm);
  const revisions = { version: detail.version };
  await post(`${conv}/reprocess`, revisions, 202);
  await post(`${conv}/reprocess`, revisions, 409);
  await run();
  assert.equal((await get(taskPath)).title, confirm.title);
  assert.equal((await get('/tasks')).items.length, 2);
  assert.equal((await get(journal)).userContent.text, edit.text);
  assert.equal((await get('/points?bookmarked=true')).items[0].text, pin.text);
  assert.equal((await get('/reminders?status=scheduled')).items.length, 1);
  const hits = await get('/search?q=Zephyr&limit=1');
  assert.ok(hits.nextCursor);
  assert.notEqual(
    (await get(`/search?q=Zephyr&cursor=${hits.nextCursor}`)).items[0].id,
    hits.items[0].id,
  );
  assert.equal((await get('/search?q=Zephyr', 200, b)).items.length, 0);
  assert.equal((await get('/search?q=Zephyr')).items.length, 3);
  assert.ok(
    (await get('/search?q=slides')).items.some((x: { kind: string }) => x.kind === 'segment'),
  );
  const exp = `/exports/${(await post('/exports', undefined, 202)).id}`;
  await post(`${exp}/authorize`, { format: 'json' }, 404, b);
  const auth = await post(`${exp}/authorize`, { format: 'json' });
  const ticket = { token: auth.token };
  await post(`${exp}/download`, ticket, 404, b);
  const result = await post(`${exp}/download`, ticket);
  assert.ok(result.items.some((x: { kind: string }) => x.kind === 'segment'));
  assert.ok(!JSON.stringify(result).includes('storage_key'));
  const md = await post(`${exp}/authorize`, { format: 'markdown', day });
  await post(`${exp}/download`, ticket, 404);
  const output = await post(`${exp}/download`, { token: md.token });
  assert.ok(output.includes('Personal Zephyr') && !output.includes(second));
  await admin.export_requests.update({
    where: { id: exp.split('/')[2] },
    data: { expires_at: new Date(0) },
  });
  await post(`${exp}/download`, { token: md.token }, 410);
  await del(pointPath);
  assert.equal((await get(`/points${range}`)).items.length, 0);
  const home = await get('/today');
  assert.equal(home.device.id, device.id);
  const manual = await post(
    '/tasks',
    {
      title: 'Manual Orchid',
      priority: 'high',
      owner: 'me',
      description: 'review',
      deadline: { date: home.day, time: '12:00', timezone },
    },
    201,
  );
  const path = `/tasks/${manual.id}`;
  assert.equal(manual.dueAt, `${home.day}T06:30:00.000Z`);
  for (const filter of ['today', 'this_week', 'upcoming'])
    assert.ok((await get(`/tasks?filter=${filter}&q=Orchid`)).items.length);
  assert.equal((await get('/search?q=Orchid')).items.length, 1);
  const due = await patch(path, {
    version: manual.version,
    deadline: { date: shift(home.day, 1), timezone },
  });
  assert.equal((await get('/tasks?filter=tomorrow')).items.length, 1);
  const unscheduled = await patch(path, { version: due.version, deadline: null });
  assert.equal((await get('/tasks?filter=no_date')).items[0].id, manual.id);
  await post(
    '/tasks',
    {
      title: 'fold',
      deadline: { date: '2025-11-02', time: '01:30', timezone: 'America/New_York' },
    },
    400,
  );
  const notify = await post(`${path}/reminders`, alarm);
  await admin.reminders.update({
    where: { id: notify.id },
    data: { scheduled_at: new Date(Date.now() - 5000) },
  });
  const inbox = new TestInbox();
  await deliver(db, {
    async send() {
      throw Error('offline');
    },
  });
  assert.equal((await admin.reminders.findUniqueOrThrow({ where: { id: notify.id } })).attempts, 1);
  await admin.reminders.update({ where: { id: notify.id }, data: { retry_at: new Date(0) } });
  await Promise.all([deliver(db, inbox), deliver(db, inbox)]);
  assert.equal(inbox.ids.size, 1);
  assert.equal((await get('/reminders?status=sent')).items[0].id, notify.id);
  await patch(path, { version: unscheduled.version, status: 'completed' });
  assert.equal((await get('/tasks?filter=completed')).items[0].id, manual.id);
  await del(path);
  await get(path, 404);
  // Model a later sync on a different network. The production rate limit
  // remains enabled across the 120+ requests in this compressed test.
  ownerAddress = '127.0.6.5';
  const deletion = await del(conv);
  await get(conv, 404);
  await get(`/recordings/${rid}/transcript`, 404);
  assert.equal((await get('/reminders?status=scheduled')).items.length, 0);
  assert.equal((await get(taskPath)).evidenceInvalidated, true);
  assert.equal((await get('/search?q=Zephyr')).items.length, 0);
  await get(`/removals/${deletion.removalId}`, 404, b);
  await run();
  assert.equal((await get(journal)).userContent.text, edit.text);
  assert.equal((await get('/search?q=Zephyr')).items.length, 1);
  await reconcile(db, storage);
  await finishCleanup(db);
  assert.equal((await get(`/removals/${deletion.removalId}`)).status, 'complete');
  await assert.rejects(stat(`${root}/${user_id}/${rid}.wav`));
  const other = `/recordings/${second}/transcript`;
  const old = await get(other);
  const body = { version: old.version, segmentId: old.segments[0].id, text: 'Corrected' };
  const transcript = `/transcripts/${old.id}`;
  await patch(transcript, body, 404, b);
  await patch(transcript, body);
  assert.equal((await get(other)).version, 2);
  assert.equal((await get(`${other}?version=1`)).id, old.id);
  await patch('/settings', {
    externalAiOptIn: false,
    notifications: false,
    audioRetentionDays: 0,
    transcriptRetentionDays: 1,
  });
  await post(
    `/conversations/${old.conversationId}/reprocess`,
    { version: (await get(`/conversations/${old.conversationId}`)).version },
    403,
  );
  await expire(db);
  const broken = {
    ...storage,
    async remove() {
      throw Error('busy');
    },
  };
  assert.ok(await reconcile(db, broken));
  await reconcile(db, storage);
  assert.equal((await get(`/recordings/${second}`)).audioRetained, false);
  await get(other);
  await admin.recordings.update({
    where: { id: second },
    data: { created_at: new Date(Date.now() - 172800000) },
  });
  await expire(db);
  await get(other, 404);
  assert.equal(await admin.transcripts.count({ where: { user_id } }), 0);
  await patch('/settings', { externalAiOptIn: true, audioRetentionDays: 7 });
  const session = randomUUID();
  const clip = await upload(day, session);
  await upload(day, session);
  await run();
  const group = (await get(`/recordings/${clip}/transcript`)).conversationId;
  const url = `/conversations/${group}/transcript?limit=1`;
  const one = await get(url);
  assert.ok(one.nextCursor);
  const two = await get(`${url}&cursor=${one.nextCursor}`);
  assert.notEqual(one.items[0].recordingId, two.items[0].recordingId);
  const suggestion = (await get('/tasks?filter=candidates')).items[0];
  await patch(`/tasks/${suggestion.id}`, { version: suggestion.version, status: 'dismissed' });
  await del(`/tasks/${suggestion.id}`);
  const retained = await get(`/conversations/${group}/notes`);
  assert.ok(!retained.items.some((f: { category: string }) => f.category === 'action_items'));
  await del(`/conversations/${group}`);
  await get(`/recordings/${clip}`, 404);
  const pending = await upload(day);
  const pendingTask = await post('/tasks', { title: 'Practice' }, 201);
  const taskUrl = `/tasks/${pendingTask.id}`;
  await post(`${taskUrl}/reminders`, alarm, 409);
  await patch('/settings', { notifications: true });
  await post(`${taskUrl}/reminders`, alarm);
  await patch('/settings', { notifications: false });
  assert.equal((await get('/reminders?status=scheduled')).items.length, 0);
  await patch(taskUrl, { version: pendingTask.version, status: 'cancelled' });
  await send('DELETE', '/account', 202, { confirm: true });
  await finishCleanup(db);
  assert.equal(
    (await admin.jobs.findFirstOrThrow({ where: { user_id, target_id: pending } })).status,
    'cancelled',
  );
  assert.equal(await admin.users.count({ where: { id: user_id } }), 1);
  await reconcile(db, storage);
  await get('/me', 401);
  await finishCleanup(db);
  assert.equal(await admin.users.count({ where: { id: user_id } }), 0);
  assert.ok(await admin.deletion_requests.count({ where: { status: 'complete', user_id: null } }));
  await get('/me', 200, b);
}
