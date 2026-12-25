import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import contract from '../../../contracts/jobs.json' with { type: 'json' };
import type { Range, StartClip } from '../../../contracts/schema.ts';
import type { Principal } from '../auth/identity.ts';
import { asOwner } from '../db/owner.ts';
import { failure } from '../errors.ts';
import { bounds } from '../memory/common.ts';
import type { ClipStorage } from './volume.ts';

type Tx = Prisma.TransactionClient;
const jobType = 'transcribe';
const policy = contract['x-policy'];
if (!contract.properties.type.enum.includes(jobType))
  throw Error('Missing transcription job contract');
const key = (id: string) => `${jobType}:v${policy.version}:${id}`;
const revision = { increment: 1 };
const touch = () => ({ touched_at: new Date(), revision });
const includeJob = {
  jobs: {
    where: { type: jobType },
    select: {
      status: true,
      attempts: true,
      next_run_at: true,
      error_code: true,
      idempotency_key: true,
    },
  },
} as const;
type Row = Prisma.recordingsGetPayload<{ include: typeof includeJob }>;
const defaults = { quotaBytes: 4 * 1024 ** 3, maxActive: 4096, maxOpen: 120 };
export type Limits = typeof defaults;

function normalize(input: StartClip) {
  const pcm = input.codec === 'pcm_s16le';
  if (input.sizeBytes !== (pcm ? 44 + 32 * input.durationMs : 58 + 16 * input.durationMs))
    throw failure(400, 'length_mismatch');
  const at = new Date(input.captureStartAt);
  if (!Number.isFinite(at.getTime()) || at.getTime() < 0 || at.getTime() > Date.now() + 300000)
    throw failure(400, 'capture_time');
  let day: string;
  try {
    day = new Intl.DateTimeFormat('sv-SE', {
      timeZone: input.captureTimezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(at);
  } catch {
    throw failure(400, 'invalid_timezone');
  }
  return {
    device_id: input.deviceId.toLowerCase(),
    clip_id: input.clipId.toLowerCase(),
    capture_session_id: input.sessionId.toLowerCase(),
    sequence: BigInt(input.sequence),
    capture_start_at: at,
    capture_timezone: input.captureTimezone,
    local_date: new Date(`${day}T00:00:00Z`),
    duration_ms: input.durationMs,
    codec: input.codec,
    size_bytes: BigInt(input.sizeBytes),
    checksum: input.sha256,
  };
}

function present(row: Row) {
  const job = row.jobs.find((j) => j.idempotency_key === key(row.id));
  return {
    id: row.id,
    audioRetained: row.status === 'stored' && !row.purged_at && !row.audio_expired_at,
    transcriptExpired: !!row.transcript_expired_at,
    deviceId: row.device_id,
    clipId: row.clip_id,
    sessionId: row.capture_session_id as string,
    sequence: Number(row.sequence),
    captureStartAt: row.capture_start_at.toISOString(),
    captureTimezone: row.capture_timezone,
    localDate: row.local_date.toISOString().slice(0, 10),
    durationMs: row.duration_ms,
    codec: row.codec as StartClip['codec'],
    sizeBytes: Number(row.size_bytes),
    sha256: row.checksum,
    createdAt: row.created_at.toISOString(),
    uploadedBytes: Number(row.uploaded_bytes),
    ingestion: row.status,
    transcription: job?.status ?? 'not_queued',
    aiProcessing: row.ai_status,
    attempts: job?.attempts ?? 0,
    nextRunAt: job?.status === 'queued' ? job.next_run_at.toISOString() : null,
    errorCode: job?.error_code ?? null,
    revision: row.revision,
  };
}

async function authorized(tx: Tx, user_id: string, id: string) {
  const row = await tx.recordings.findFirst({
    where: { user_id, id, capture_session_id: { not: null }, deleted_at: null },
    include: includeJob,
  });
  if (!row) throw failure(404, 'not_found');
  return row;
}

async function permit(tx: Tx, user_id: string, device_id: string) {
  const device = await tx.devices.findFirst({
    where: { id: device_id, user_id, state: 'paired', hardware_keys: { disabled_at: null } },
    select: { id: true },
  });
  if (!device) throw failure(404, 'not_found');
  const settings = await tx.user_settings.findUnique({
    where: { user_id },
    select: { recording_acknowledged: true },
  });
  if (!settings?.recording_acknowledged) throw failure(403, 'acknowledgement_required');
}

async function publish(tx: Tx, storage: ClipStorage, row: Row) {
  const { id, user_id } = row;
  if (row.status === 'stored') {
    if (!row.jobs.some((j) => j.idempotency_key === key(id))) throw failure(503, 'job_missing');
    if (row.audio_expired_at) throw failure(409, 'audio_expired');
    await storage.verify(row);
    return present(row);
  }
  if (row.status !== 'uploading' || row.uploaded_bytes !== row.size_bytes)
    throw failure(409, 'upload_incomplete');
  await storage.finalize(row);
  await tx.$executeRaw`INSERT INTO jobs(user_id,type,target_id,idempotency_key)
    VALUES (${user_id}::uuid,${jobType},${id}::uuid,${key(id)})`;
  return present(
    await tx.recordings.update({
      where: { id, user_id },
      data: { status: 'stored', ...touch() },
      include: includeJob,
    }),
  );
}

export function recordingService(
  db: PrismaClient,
  storage: ClipStorage,
  limits: Limits = defaults,
) {
  async function reserve(tx: Tx, user_id: string, bytes: number) {
    const where = { user_id, purged_at: null };
    const active = await tx.recordings.aggregate({
      where,
      _sum: { size_bytes: true },
      _count: true,
    });
    if (
      Number(active._sum.size_bytes ?? 0) + bytes > limits.quotaBytes ||
      active._count >= limits.maxActive
    )
      throw failure(429, 'recording_quota');
    if ((await tx.recordings.count({ where: { user_id, status: 'uploading' } })) >= limits.maxOpen)
      throw failure(429, 'upload_quota');
    await storage.admit(bytes);
  }
  return {
    async start(actor: Principal, input: StartClip) {
      const meta = normalize(input);
      return asOwner(db, actor, async (tx, user_id) => {
        await permit(tx, user_id, meta.device_id);
        const prior = await tx.recordings.findFirst({
          where: { user_id, device_id: meta.device_id, clip_id: meta.clip_id },
          include: includeJob,
        });
        if (prior) {
          if (prior.deleted_at) throw failure(409, 'clip_deleted');
          if (
            prior.checksum !== meta.checksum ||
            prior.capture_session_id !== meta.capture_session_id ||
            prior.sequence !== meta.sequence ||
            prior.capture_start_at.getTime() !== meta.capture_start_at.getTime() ||
            prior.capture_timezone !== meta.capture_timezone ||
            prior.duration_ms !== meta.duration_ms ||
            prior.codec !== meta.codec ||
            prior.size_bytes !== meta.size_bytes
          )
            throw failure(409, 'clip_conflict');
          if (prior.status === 'stored') return publish(tx, storage, prior);
          if (prior.status === 'uploading') {
            if (await storage.finalized(prior)) return publish(tx, storage, prior);
            if ((await storage.partialSize(prior)) >= Number(prior.uploaded_bytes))
              return present(prior);
            // A lost partial or rolled back cleanup must restart at a known boundary.
            await storage.remove(prior);
            return present(
              await tx.recordings.update({
                where: { id: prior.id, user_id },
                data: { uploaded_bytes: 0, ...touch() },
                include: includeJob,
              }),
            );
          }
          if (prior.status !== 'expired') throw failure(409, 'clip_conflict');
          await reserve(tx, user_id, input.sizeBytes);
          return present(
            await tx.recordings.update({
              where: { user_id, id: prior.id },
              data: { status: 'uploading', purged_at: null, ...touch() },
              include: includeJob,
            }),
          );
        }
        await reserve(tx, user_id, input.sizeBytes);
        const id = randomUUID();
        return present(
          await tx.recordings.create({
            data: {
              ...meta,
              user_id,
              id,
              storage_key: `${user_id}/${id}.wav`,
              status: 'uploading',
            },
            include: includeJob,
          }),
        );
      });
    },
    write(actor: Principal, id: string, offset: number, data: Buffer) {
      return asOwner(db, actor, async (tx, user_id) => {
        const row = await authorized(tx, user_id, id);
        await permit(tx, user_id, row.device_id);
        const current = Number(row.uploaded_bytes);
        const end = offset + data.length;
        if (row.status !== 'uploading' || offset > current || (offset < current && end > current))
          throw failure(409, 'offset_conflict');
        if (
          !data.length ||
          end > Number(row.size_bytes) ||
          (end < Number(row.size_bytes) && data.length < 65536)
        )
          throw failure(400, 'invalid_chunk');
        await storage.write(row, offset, data, offset < current);
        if (offset === current)
          await tx.recordings.update({
            where: { user_id, id },
            data: { uploaded_bytes: end, ...touch() },
          });
        return { id, uploadedBytes: Math.max(current, end) };
      });
    },
    async finalize(actor: Principal, id: string) {
      const result = await asOwner(db, actor, async (tx, user_id) => {
        const row = await authorized(tx, user_id, id);
        await permit(tx, user_id, row.device_id);
        try {
          return await publish(tx, storage, row);
        } catch (e) {
          if (
            row.status !== 'uploading' ||
            ![415, 422].includes((e as { statusCode: number }).statusCode)
          )
            throw e;
          // Commit a clean restart point for invalid partials before returning the error.
          await storage.remove(row);
          await tx.recordings.update({
            where: { id, user_id },
            data: { uploaded_bytes: 0, ...touch() },
          });
          return { error: e };
        }
      });
      if ('error' in result) throw result.error;
      return result;
    },
    detail(actor: Principal, id: string) {
      return asOwner(db, actor, async (tx, user_id) => {
        const row = await authorized(tx, user_id, id);
        if (row.status === 'stored' && !row.audio_expired_at) return publish(tx, storage, row);
        return present(row);
      });
    },
    list(actor: Principal, page: Range) {
      return asOwner(db, actor, async (tx, user_id) => {
        const size = Number(page.limit ?? 20);
        const cursor = page.cursor ? await authorized(tx, user_id, page.cursor) : undefined;
        const rows = await tx.recordings.findMany({
          where: {
            user_id,
            deleted_at: null,
            capture_session_id: { not: null },
            local_date: bounds(page),
            OR: cursor
              ? [
                  { capture_start_at: { lt: cursor.capture_start_at } },
                  { capture_start_at: cursor.capture_start_at, id: { lt: cursor.id } },
                ]
              : undefined,
          },
          orderBy: [{ capture_start_at: 'desc' }, { id: 'desc' }],
          take: size + 1,
          include: includeJob,
        });
        return {
          items: rows.slice(0, size).map(present),
          nextCursor: rows.length > size ? (rows[size - 1]?.id ?? null) : null,
        };
      });
    },
    retry(actor: Principal, id: string) {
      return asOwner(db, actor, async (tx, user_id) => {
        const row = await authorized(tx, user_id, id);
        await permit(tx, user_id, row.device_id);
        if (row.status !== 'stored') throw failure(409, 'not_retryable');
        if (row.audio_expired_at) throw failure(409, 'audio_expired');
        await storage.verify(row);
        const changed = await tx.jobs.updateMany({
          where: {
            user_id,
            type: jobType,
            target_id: id,
            idempotency_key: key(row.id),
            status: 'failed',
            manual_retries: { lt: policy.manualRetries },
          },
          data: {
            status: 'queued',
            attempts: 0,
            next_run_at: new Date(),
            manual_retries: { increment: 1 },
            error_code: null,
            revision,
          },
        });
        if (!changed.count) throw failure(409, 'not_retryable');
        return present(await authorized(tx, user_id, id));
      });
    },
    remove(actor: Principal, id: string) {
      return asOwner(db, actor, async (tx, user_id) => {
        await authorized(tx, user_id, id);
        await tx.jobs.updateMany({
          where: {
            user_id,
            type: jobType,
            target_id: id,
            status: { in: ['queued', 'running', 'failed'] },
          },
          data: { status: 'cancelled', lease_until: null, lease_token: null, revision },
        });
        await tx.recordings.update({
          where: { id, user_id },
          data: { status: 'deleted', deleted_at: new Date(), ai_status: 'cancelled', ...touch() },
        });
        const log = await tx.removal_log.findFirstOrThrow({
          where: { user_id, target_id: id, kind: 'recording' },
        });
        return { ok: true, removalId: log.id, offlineCleanupPending: true };
      });
    },
  };
}

// Internal maintenance has no session. Serialize with all owner writes and
// re-read every candidate after acquiring the lock. A reservation always
// precedes filesystem writes, even when a finalization transaction rolls back.
export async function reconcile(
  db: PrismaClient,
  storage: ClipStorage,
  now = Date.now(),
  scan: { after?: string } = {},
) {
  const stale = new Date(now - 86400000);
  const cutoff = new Date(now - 60000);
  const due = {
    capture_session_id: { not: null },
    purged_at: null,
    OR: [
      { status: 'deleted' },
      { status: 'stored', audio_expired_at: { not: null } },
      { status: 'uploading', touched_at: { lt: stale } },
      {
        status: 'uploading',
        uploaded_bytes: { equals: db.recordings.fields.size_bytes },
        touched_at: { lt: cutoff },
      },
    ],
  };
  // Sweep a bounded page per tick. Full partials waiting for an explicit
  // finalize and repeated storage errors must not starve later reservations.
  const batch = await db.recordings.findMany({
    where: { ...due, id: scan.after ? { gt: scan.after } : undefined },
    select: { id: true, user_id: true },
    orderBy: { id: 'asc' },
    take: 32,
  });
  scan.after = batch.length === 32 ? batch.at(-1)?.id : undefined;
  let failures = 0;
  for (const { id, user_id } of batch) {
    try {
      await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM users WHERE id=${user_id}::uuid FOR UPDATE`;
        const row = await tx.recordings.findFirst({
          where: { ...due, id, user_id },
          include: includeJob,
        });
        if (!row) return;
        if (row.status === 'stored' && row.audio_expired_at) {
          await storage.remove(row);
          await tx.recordings.update({
            where: { id, user_id },
            data: { purged_at: new Date(), ...touch() },
          });
          return;
        }
        if (row.status === 'uploading' && (await storage.finalized(row))) {
          try {
            await permit(tx, user_id, row.device_id);
            await publish(tx, storage, row);
            return;
          } catch (e) {
            if (![403, 404, 415, 422].includes((e as { statusCode: number }).statusCode)) throw e;
          }
        } else if (row.status !== 'deleted' && row.touched_at >= stale) return;
        await storage.remove(row);
        await tx.recordings.update({
          where: { id, user_id },
          data: {
            status: row.deleted_at ? 'deleted' : 'expired',
            purged_at: new Date(),
            uploaded_bytes: 0,
            ...touch(),
          },
        });
      });
    } catch {
      failures++;
    }
  }
  return failures;
}
