import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { Fact, Grant, SearchQuery } from '../../../contracts/schema.ts';
import type { Principal } from '../auth/identity.ts';
import { asOwner, requireFresh } from '../db/owner.ts';
import { failure, required } from '../errors.ts';
import { bounds, increment, isoDay, type Tx } from './common.ts';
import { visibleFacts } from './points.ts';

type Item = {
  id: string;
  kind: string;
  day: Date | null;
  body: string;
  conversation_id: string | null;
  recording_id: string | null;
};
type Portable = Item & { extra: Record<string, unknown> };
const project = (r: Item) => ({
  id: r.id,
  kind: r.kind,
  day: r.day ? isoDay(r.day) : null,
  conversationId: r.conversation_id,
  recordingId: r.recording_id,
  text: r.body.trim(),
});
const hash = (v: string) => createHash('sha256').update(v).digest('hex');
function batch<R extends Item>(rows: R[], limit: number) {
  const last = rows[limit - 1];
  return {
    items: rows.slice(0, limit),
    nextCursor: rows.length > limit && last ? `${last.kind}:${last.id}` : null,
  };
}
function anchor(cursor?: string) {
  const [kind, id] = cursor?.split(':') ?? [];
  if (cursor && (!id || !/^([a-f0-9]{8}-)([a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)))
    throw failure(400, 'invalid_cursor');
  return [kind ?? '', id ?? '00000000-0000-0000-0000-000000000000'] as const;
}
// Export uses a live view on each bounded page. No cached archive survives a deletion.
async function archive(tx: Tx, u: string, day: Date | null, cursor?: string) {
  const [kind, id] = anchor(cursor);
  const rows = await tx.$queryRaw<Portable[]>`
 SELECT kind,id,day,body,conversation_id,recording_id,extra FROM (
 SELECT * FROM companion_index WHERE user_id=${u}::uuid
 UNION ALL
 SELECT user_id,'recording',id,local_date,'',NULL,id,jsonb_build_object('capture',capture_start_at,'durationMs',duration_ms,'timezone',capture_timezone,'codec',codec,'deviceId',device_id,'clipId',clip_id,'sessionId',capture_session_id,'sequence',sequence)
 FROM recordings WHERE user_id=${u}::uuid AND deleted_at IS NULL AND status='stored'
 UNION ALL
 SELECT user_id,'device',id,NULL,name,NULL,NULL,jsonb_build_object('state',state,'pairedAt',paired_at)
 FROM devices WHERE user_id=${u}::uuid AND ${day}::date IS NULL
 UNION ALL
 SELECT user_id,'settings',user_id,NULL,'',NULL,NULL,to_jsonb(s)-'user_id'
 FROM user_settings s WHERE user_id=${u}::uuid AND ${day}::date IS NULL
 UNION ALL
 SELECT id,'profile',id,NULL,name,NULL,NULL,jsonb_build_object('email',email,'createdAt',created_at)
 FROM users WHERE id=${u}::uuid AND ${day}::date IS NULL
 UNION ALL
 SELECT r.user_id,'reminder',r.id,(r.scheduled_at AT TIME ZONE r.timezone)::date,'',NULL,NULL,
 jsonb_build_object('taskId',task_id,'scheduledAt',scheduled_at,'status',r.status,'timezone',r.timezone)
 FROM reminders r JOIN tasks t ON (t.user_id,t.id)=(r.user_id,r.task_id) WHERE r.user_id=${u}::uuid AND t.removed_at IS NULL AND r.status<>'cancelled'
 ) data WHERE user_id=${u}::uuid AND (kind,id)>(${kind}::text,${id}::uuid)
 AND (${day}::date IS NULL OR day=${day}::date OR (kind='task' AND (extra->>'captureDay')::date=${day}::date))
 ORDER BY kind,id LIMIT 21`;
  const page = batch(rows, 20);
  const items = [];
  for (const row of page.items) {
    if (row.kind === 'journal') {
      const hours = (row.extra.hours ?? []) as { items: Fact[] }[];
      const filter = await visibleFacts(
        tx,
        u,
        hours.flatMap((h) => h.items),
      );
      for (const h of hours)
        h.items = filter(h.items).map((f) => {
          // Internal deduplication material is not a public source identifier.
          const { key: _, ...safe } = f as Fact & { key?: string };
          return safe;
        });
    }
    items.push({ ...project(row), details: row.extra });
  }
  return { items, nextCursor: page.nextCursor };
}
export function portability(db: PrismaClient) {
  return {
    search: (actor: Principal, q: SearchQuery) =>
      asOwner(db, actor, async (tx, u) => {
        const { gte, lte } = bounds(q);
        const [kind, id] = anchor(q.cursor);
        const limit = Number(q.limit ?? 20);
        const rows = await tx.$queryRaw<Item[]>`
 SELECT id,kind,day,body,conversation_id,recording_id FROM companion_index
 WHERE user_id=${u}::uuid AND (kind,id)>(${kind}::text,${id}::uuid)
 AND (${gte ?? null}::date IS NULL OR day>=${gte ?? null}::date)
 AND (${lte ?? null}::date IS NULL OR day<=${lte ?? null}::date)
 AND (to_tsvector('simple',body) @@ plainto_tsquery('simple',${q.q})
 OR (octet_length(${q.q}::text)>length(${q.q}::text) AND strpos(lower(body),lower(${q.q}))>0))
 ORDER BY kind,id LIMIT ${limit + 1}`;
        const page = batch(rows, limit);
        return { ...page, items: page.items.map(project) };
      }),
    authorize(actor: Principal, id: string, input: Grant) {
      requireFresh(actor);
      return asOwner(db, actor, async (tx, user_id) => {
        const row = required(
          (await tx.export_requests.findFirst({ where: { user_id, id } })) ?? undefined,
        );
        if (
          !['pending', 'ready'].includes(row.status) ||
          row.created_at.getTime() < Date.now() - 900000 ||
          (row.expires_at && row.expires_at <= new Date())
        )
          throw failure(410, 'export_expired');
        const local_date = input.day ? new Date(input.day) : null;
        if (local_date && !(await tx.daily_journals.findFirst({ where: { user_id, local_date } })))
          throw failure(404, 'not_found');
        const token = randomBytes(32).toString('base64url');
        const expires_at = new Date(
          Math.min(Date.now() + 300000, row.created_at.getTime() + 900000),
        );
        await tx.export_requests.update({
          where: { user_id, id },
          data: {
            status: 'ready',
            local_date,
            session_id: actor.sessionId,
            format: input.format,
            grant_hash: hash(token),
            expires_at,
            revision: increment,
            updated_at: new Date(),
          },
        });
        return { token, expiresAt: expires_at.toISOString() };
      });
    },
    download: (actor: Principal, id: string, input: { token: string; cursor?: string }) =>
      asOwner(db, actor, async (tx, user_id) => {
        const grant = required(
          (await tx.export_requests.findFirst({
            where: { user_id, id, session_id: actor.sessionId, grant_hash: hash(input.token) },
          })) ?? undefined,
        );
        if (grant.status !== 'ready' || !grant.expires_at || grant.expires_at <= new Date())
          throw failure(410, 'export_expired');
        if (
          await tx.journal_dirty.findFirst({
            where: {
              user_id,
              local_date: grant.local_date ?? undefined,
              run_at: { lte: new Date() },
            },
          })
        )
          throw failure(409, 'recomputing');
        const page = await archive(tx, user_id, grant.local_date, input.cursor);
        const markdown = grant.format === 'markdown';
        const body = markdown
          ? '# AI Pendant\n\n' +
            page.items
              .map(
                (i) =>
                  '## ' +
                  i.kind +
                  ' ' +
                  (i.day ?? '') +
                  '\n\n    ' +
                  i.text.replace(/\r\n?|\n/g, '\n    ') +
                  '\n\n    ' +
                  JSON.stringify({ ...i, text: undefined }) +
                  '\n',
              )
              .join('\n')
          : JSON.stringify(page);
        return { body, markdown, nextCursor: page.nextCursor };
      }),
  };
}
