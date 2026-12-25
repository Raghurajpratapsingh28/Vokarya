import { BlockList, isIPv4 } from 'node:net';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import type { PrismaClient, reminders } from '@prisma/client';
import type { ReminderQuery, Schedule } from '../../../contracts/schema.ts';
import type { Principal } from '../auth/identity.ts';
import { asOwner, pagination } from '../db/owner.ts';
import { failure, required } from '../errors.ts';
import { increment, localDay, same, type Tx } from './common.ts';
import { findTask } from './tasks.ts';

const message = 'You have a task reminder.';
function view(r: reminders) {
  return {
    id: r.id,
    taskId: r.task_id,
    scheduledAt: r.scheduled_at.toISOString(),
    timezone: r.timezone,
    version: r.revision,
    status: r.status,
    sentAt: r.sent_at?.toISOString() ?? null,
    message,
  };
}
async function owned(tx: Tx, user_id: string, id: string) {
  return required(
    (await tx.reminders.findFirst({
      where: { id, user_id, tasks: { user_id, removed_at: null } },
    })) ?? undefined,
  );
}
async function schedule(tx: Tx, user_id: string, task_id: string, input: Schedule) {
  const task = await findTask(tx, user_id, task_id);
  if (task.status !== 'confirmed' || task.invalidated_at) throw failure(409, 'task_not_eligible');
  if (!(await tx.user_settings.findUniqueOrThrow({ where: { user_id } })).notifications)
    throw failure(409, 'notifications_disabled');
  const scheduled_at = new Date(input.scheduledAt);
  localDay(input.timezone, scheduled_at);
  const prior = await tx.reminders.findFirst({ where: { user_id, task_id, scheduled_at } });
  if (prior && ['scheduled', 'sent'].includes(prior.status)) return view(prior);
  if (scheduled_at.getTime() <= Date.now()) throw failure(400, 'future_required');
  // One active alarm per task. A retry at the same instant reuses the original row.
  const data = {
    scheduled_at,
    timezone: input.timezone,
    status: 'scheduled',
    attempts: 0,
    retry_at: null,
  };
  await tx.reminders.updateMany({
    where: { user_id, task_id, status: 'scheduled' },
    data: { status: 'cancelled', revision: increment },
  });
  return view(
    prior
      ? await tx.reminders.update({
          where: { user_id, id: prior.id },
          data: { ...data, revision: increment },
        })
      : await tx.reminders.create({
          data: {
            user_id,
            task_id,
            ...data,
            dedupe_key: `${task_id}:${scheduled_at.toISOString()}`,
          },
        }),
  );
}
export function reminderStore(db: PrismaClient) {
  return {
    list: (actor: Principal, q: ReminderQuery) =>
      asOwner(db, actor, async (tx, user_id) => {
        const p = pagination(q);
        return p.result(
          (
            await tx.reminders.findMany({
              where: {
                user_id,
                ...p.filter,
                task_id: q.taskId,
                status: q.status,
                tasks: { user_id, removed_at: null },
              },
              ...p.options,
            })
          ).map(view),
        );
      }),
    create: (actor: Principal, id: string, input: Schedule) =>
      asOwner(db, actor, (tx, u) => schedule(tx, u, id, input)),
    change: (actor: Principal, id: string, input: Schedule & { version: number }) =>
      asOwner(db, actor, async (tx, u) => {
        const old = await owned(tx, u, id);
        same(old.revision, input.version);
        if (old.status !== 'scheduled') throw failure(409, 'inactive_reminder');
        return schedule(tx, u, old.task_id, input);
      }),
    cancel: (actor: Principal, id: string) =>
      asOwner(db, actor, async (tx, user_id) => {
        const old = await owned(tx, user_id, id);
        if (old.status === 'sent') throw failure(409, 'already_sent');
        if (old.status !== 'cancelled')
          await tx.reminders.update({
            where: { id, user_id },
            data: { status: 'cancelled', revision: increment },
          });
        return { ok: true };
      }),
  };
}

// The durable sent row is the private inbox. An optional relay can wake the
// phone. Its contract requires persistent deduplication by reminder ID.
export interface NotificationAdapter {
  send(notice: { id: string; recipient: string; message: string }): Promise<void>;
}
// Resolve once, validate and connect to that address. Never re-resolve at
// request time. Conservative IPv4-only relay policy for the first deployment.
const denied = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const)
  denied.addSubnet(network, prefix);
export function relayAddressAllowed(address: string) {
  return isIPv4(address) && !denied.check(address);
}
export function notificationAdapter(env: NodeJS.ProcessEnv): NotificationAdapter | undefined {
  if (!env.NOTIFICATION_RELAY_ENABLED || env.NOTIFICATION_RELAY_ENABLED === 'false') return;
  const key = env.NOTIFICATION_RELAY_KEY;
  const url = new URL(env.NOTIFICATION_RELAY_URL ?? '');
  if (
    env.NOTIFICATION_RELAY_ENABLED !== 'true' ||
    !key ||
    !/^[A-Za-z0-9_-]{32,256}$/.test(key) ||
    url.protocol !== 'https:' ||
    url.port ||
    isIPv4(url.hostname) ||
    !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname) ||
    url.hostname.endsWith('.localhost') ||
    url.hostname.endsWith('.local') ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error('Invalid notification relay');
  return {
    async send(notice) {
      const signal = AbortSignal.timeout(1500);
      const destination = await Promise.race([
        lookup(url.hostname, { family: 4 }),
        new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(Error('Relay timeout')), { once: true }),
        ),
      ]);
      if (!relayAddressAllowed(destination.address)) throw Error('Invalid relay address');
      await new Promise<void>((resolve, reject) => {
        const req = request(
          {
            hostname: destination.address,
            servername: url.hostname,
            port: 443,
            method: 'POST',
            agent: false,
            path: url.pathname,
            signal,
            minVersion: 'TLSv1.2',
            headers: {
              host: url.hostname,
              authorization: 'Bearer ' + key,
              'content-type': 'application/json',
              'Idempotency-Key': notice.id,
            },
          },
          (response) => {
            const code = response.statusCode ?? 0;
            response.destroy();
            if (code >= 200 && code < 300) resolve();
            else reject(Error('Relay failed'));
          },
        );
        req.once('error', reject);
        req.end(JSON.stringify(notice));
      });
    },
  };
}
export async function deliver(db: PrismaClient, adapter?: NotificationAdapter) {
  const due = await db.$queryRaw<
    { user_id: string; id: string }[]
  >`SELECT user_id,id FROM reminders WHERE status='scheduled' AND scheduled_at<=now()
 AND (retry_at IS NULL OR retry_at<=now()) ORDER BY scheduled_at,id LIMIT 16`;
  for (const { user_id, id } of due) {
    await db.$transaction(async (tx) => {
      // Same lock order as settings, edits and erasure. External requests have a
      // hard deadline shorter than the transaction timeout.
      const live =
        await tx.$queryRaw`SELECT id FROM users WHERE id=${user_id}::uuid AND deletion_requested_at IS NULL FOR UPDATE`;
      if (!(live as unknown[]).length) return;
      const r = await tx.reminders.findFirst({
        where: {
          id,
          user_id,
          status: 'scheduled',
          scheduled_at: { lte: new Date() },
          OR: [{ retry_at: null }, { retry_at: { lte: new Date() } }],
          tasks: { user_id, status: 'confirmed', removed_at: null, invalidated_at: null },
        },
      });
      if (!r || !(await tx.user_settings.findUniqueOrThrow({ where: { user_id } })).notifications)
        return;
      try {
        await adapter?.send({ id, recipient: user_id, message });
      } catch {
        await tx.reminders.update({
          where: { id, user_id },
          data: {
            attempts: increment,
            revision: increment,
            status: r.attempts >= 4 ? 'failed' : 'scheduled',
            retry_at: new Date(Date.now() + 30000 * 2 ** r.attempts),
          },
        });
        return;
      }
      await tx.reminders.update({
        where: { id, user_id },
        data: { status: 'sent', sent_at: new Date(), attempts: increment, revision: increment },
      });
    });
  }
}
