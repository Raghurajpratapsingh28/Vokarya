import type { Prisma, PrismaClient } from '@prisma/client';
import type { Range } from '../../../contracts/schema.ts';
import type { Principal } from '../auth/identity.ts';
import { asOwner } from '../db/owner.ts';
import { present } from '../devices/repository.ts';
import { failure, required } from '../errors.ts';
import { bounds, increment, isoDay, pageBy, same, type Tx, today } from './common.ts';
import { points } from './points.ts';
import { agenda } from './tasks.ts';

function membership(user_id: string) {
  return { user_id, transcript_id: { not: null }, recordings: { user_id, deleted_at: null } };
}
function group(user_id: string) {
  return {
    user_id,
    status: { not: 'deleted' },
    conversation_recordings: { some: membership(user_id) },
  };
}
async function find(tx: Tx, u: string, id: string) {
  return required((await tx.conversations.findFirst({ where: { ...group(u), id } })) ?? undefined);
}
const include = (user_id: string) => ({
  ai_extractions: {
    where: { user_id, status: 'ready' },
    select: { input_version: true, structured_result: true },
    orderBy: { created_at: 'desc' as const },
    take: 1,
  },
  jobs: {
    where: { user_id, type: 'extract' },
    select: { status: true, idempotency_key: true },
    orderBy: { created_at: 'desc' as const },
    take: 1,
  },
  conversation_recordings: {
    where: membership(user_id),
    select: { transcripts: { select: { language: true } } },
  },
  _count: { select: { conversation_recordings: { where: membership(user_id) } } },
});
function view(row: Prisma.conversationsGetPayload<{ include: ReturnType<typeof include> }>) {
  const ai = row.ai_extractions.find((a) => a.input_version === row.revision)?.structured_result as
    | { title?: { text?: string } }
    | undefined;
  return {
    id: row.id,
    title: row.title || ai?.title?.text || '',
    titleVersion: row.title_version,
    version: row.revision,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at?.toISOString() ?? null,
    state: row.status,
    aiProcessing:
      row.jobs.find((j) => j.idempotency_key.endsWith(`:${row.revision}`))?.status ??
      'not_requested',
    recordingCount: row._count.conversation_recordings,
    languages: [
      ...new Set(row.conversation_recordings.map((m) => m.transcripts?.language ?? 'und')),
    ].sort(),
  };
}

async function dirty(tx: Tx, user_id: string, day: Date) {
  return !!(await tx.journal_dirty.findFirst({
    where: { user_id, local_date: day, run_at: { lte: new Date() } },
  }));
}
export function timeline(db: PrismaClient) {
  return {
    home: (actor: Principal) =>
      asOwner(db, actor, async (tx, user_id) => {
        const { day, timezone } = await today(tx, user_id);
        const device = await tx.devices.findFirst({ where: { user_id, state: 'paired' } });
        const [sync] = await tx.$queryRaw<
          {
            uploading: number;
            stored: number;
            transcribing: number;
            extracting: number;
            failed: number;
          }[]
        >`
 SELECT count(*) FILTER(WHERE r.status='uploading')::int AS uploading,
 count(*) FILTER(WHERE r.status='stored')::int AS stored,
 count(*) FILTER(WHERE j.status IN ('running','queued'))::int AS transcribing,
 count(*) FILTER(WHERE r.ai_status IN ('running','queued'))::int AS extracting,
 count(*) FILTER(WHERE r.ai_status='failed' OR j.status='failed' OR r.status='expired')::int AS failed
 FROM recordings r LEFT JOIN jobs j ON (j.user_id,j.recording_id)=(r.user_id,r.id) AND j.idempotency_key='transcribe:v1:'||r.id::text
 WHERE r.user_id=${user_id}::uuid AND r.deleted_at IS NULL AND r.capture_session_id IS NOT NULL`;
        const local_date = new Date(day);
        const row = (await dirty(tx, user_id, local_date))
          ? null
          : await tx.daily_journals.findFirst({ where: { user_id, local_date } });
        return {
          day,
          timezone,
          device: device ? present(device) : null,
          sync: required(sync),
          summary:
            (row?.edited_at ? (row.content as { text?: string })?.text : undefined) ??
            (row?.generated as { summary?: string })?.summary ??
            '',
          state: row?.processing_state ?? 'incomplete',
          highlights: (await points(tx, user_id, { limit: '5', from: day, to: day })).items,
          upcoming: (await agenda(tx, user_id, day)).upcoming,
        };
      }),
    list: (actor: Principal, q: Range) =>
      asOwner(db, actor, async (tx, u) => {
        const anchor = q.cursor ? await find(tx, u, q.cursor) : null;
        const rows = await tx.conversations.findMany({
          where: {
            ...group(u),
            conversation_recordings: {
              some: {
                ...membership(u),
                recordings: { user_id: u, deleted_at: null, local_date: bounds(q) },
              },
            },
            OR: anchor
              ? [
                  { starts_at: { lt: anchor.starts_at } },
                  { starts_at: anchor.starts_at, id: { lt: anchor.id } },
                ]
              : undefined,
          },
          include: include(u),
          orderBy: [{ starts_at: 'desc' }, { id: 'desc' }],
          take: Number(q.limit ?? 20) + 1,
        });
        return pageBy(rows.map(view), q);
      }),
    detail: (actor: Principal, id: string) =>
      asOwner(db, actor, async (tx, u) => {
        const row = required(
          (await tx.conversations.findFirst({ where: { ...group(u), id }, include: include(u) })) ??
            undefined,
        );
        const members = await tx.conversation_recordings.findMany({
          where: { ...membership(u), conversation_id: id },
          include: {
            transcripts: { select: { id: true, version: true, status: true } },
            recordings: {
              select: {
                capture_start_at: true,
                ai_status: true,
                jobs: { where: { user_id: u, type: 'transcribe' }, select: { status: true } },
              },
            },
          },
          orderBy: [{ recordings: { capture_start_at: 'asc' } }, { recording_id: 'asc' }],
        });
        return {
          ...view(row),
          sources: members.map((m) => ({
            recordingId: m.recording_id,
            transcriptId: required(m.transcript_id ?? undefined),
            version: m.transcripts?.version ?? 1,
            quality: m.transcripts?.status ?? 'incomplete',
            captureStartAt: m.recordings.capture_start_at.toISOString(),
            transcription: m.recordings.jobs[0]?.status ?? 'not_queued',
            aiProcessing: m.recordings.ai_status,
          })),
        };
      }),
    title: (actor: Principal, id: string, title: string, version: number) =>
      asOwner(db, actor, async (tx, user_id) => {
        same((await find(tx, user_id, id)).title_version, version);
        const row = await tx.conversations.update({
          where: { id, user_id },
          data: { title, title_version: increment },
        });
        return { version: row.title_version };
      }),
    reprocess: (actor: Principal, id: string, version: number) =>
      asOwner(db, actor, async (tx, u) => {
        same((await find(tx, u, id)).revision, version);
        if (
          !(await tx.user_settings.findUniqueOrThrow({ where: { user_id: u } })).external_ai_opt_in
        )
          throw failure(403, 'opt_in_required');
        const [row] = await tx.$queryRaw<
          { revision: number | null }[]
        >`SELECT reprocess_notes(${u}::uuid,${id}::uuid,${version}::int) AS revision`;
        if (!row?.revision) throw failure(409, 'no_ready_speech');
        return { version: row.revision };
      }),
    remove: (actor: Principal, id: string) =>
      asOwner(db, actor, async (tx, user_id) => {
        await find(tx, user_id, id);
        const members = await tx.conversation_recordings.findMany({
          where: { user_id, conversation_id: id },
        });
        const recording_ids = members.map((m) => m.recording_id);
        const log = await tx.removal_log.create({
          data: { kind: 'conversation', user_id, target_id: id, recording_ids },
        });
        await tx.recordings.updateMany({
          where: { user_id, id: { in: recording_ids }, deleted_at: null },
          data: {
            status: 'deleted',
            deleted_at: new Date(),
            ai_status: 'cancelled',
            revision: increment,
          },
        });
        return { ok: true, removalId: log.id, offlineCleanupPending: true };
      }),
    removal: (actor: Principal, id: string) =>
      asOwner(db, actor, async (tx, user_id) => {
        const row = required(
          (await tx.removal_log.findFirst({ where: { user_id, id } })) ?? undefined,
        );
        return {
          id,
          kind: row.kind,
          targetId: row.target_id,
          status: row.completed_at ? 'complete' : 'pending',
          createdAt: row.created_at.toISOString(),
          completedAt: row.completed_at?.toISOString() ?? null,
          offlineCleanupPending: true,
        };
      }),
    days: (actor: Principal, q: Range) =>
      asOwner(db, actor, async (tx, user_id) => {
        const range = bounds(q);
        const last = q.cursor
          ? required(
              (await tx.daily_journals.findFirst({ where: { user_id, id: q.cursor } })) ??
                undefined,
            )
          : undefined;
        const rows = await tx.daily_journals.findMany({
          where: { user_id, local_date: { ...range, lt: last?.local_date } },
          orderBy: { local_date: 'desc' },
          take: Number(q.limit ?? 20) + 1,
        });
        const pending = await tx.journal_dirty.findMany({
          where: {
            user_id,
            local_date: { in: rows.map((r) => r.local_date) },
            run_at: { lte: new Date() },
          },
        });
        return pageBy(
          rows.map((r) => {
            const blocked = pending.some((p) => +p.local_date === +r.local_date);
            return {
              id: r.id,
              day: isoDay(r.local_date),
              timezone: r.timezone,
              edited: !!r.edited_at,
              state: blocked ? 'incomplete' : r.processing_state,
              version: r.version,
              summary:
                (r.edited_at ? (r.content as { text?: string }).text : undefined) ??
                (blocked ? '' : ((r.generated as { summary?: string }).summary ?? '')),
            };
          }),
          q,
        );
      }),
    editDay: (actor: Principal, day: string, text: string, version: number) =>
      asOwner(db, actor, async (tx, user_id) => {
        const local_date = new Date(day);
        const row = required(
          (await tx.daily_journals.findFirst({ where: { user_id, local_date } })) ?? undefined,
        );
        same(row.version, version);
        if (await dirty(tx, user_id, local_date)) throw failure(409, 'recomputing');
        const edited = await tx.daily_journals.update({
          where: { id: row.id, user_id },
          data: { content: { text }, edited_at: new Date(), version: increment },
        });
        return { version: edited.version };
      }),
  };
}
