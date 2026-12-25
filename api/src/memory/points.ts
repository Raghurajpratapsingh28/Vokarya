import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { Fact, PointEdit, PointQuery } from '../../../contracts/schema.ts';
import type { Principal } from '../auth/identity.ts';
import { asOwner, pagination } from '../db/owner.ts';
import { required } from '../errors.ts';
import { bounds, increment, isoDay, same, type Tx } from './common.ts';

export async function visibleFacts(tx: Tx, user_id: string, items: Fact[]) {
  const ids = [
    ...new Set(items.filter((f) => f.category === 'important_points').map((f) => f.segmentId)),
  ];
  const rows = ids.length
    ? await tx.important_points.findMany({
        where: { user_id, source_segment_id: { in: ids }, revision: { gt: 1 } },
      })
    : [];
  const identity = (f: Fact) => (f as Fact & { key?: string }).key;
  const keys = [...new Set(items.flatMap((f) => identity(f) ?? []))];
  const hidden = keys.length
    ? await tx.tasks.findMany({
        where: { user_id, removed_at: { not: null }, evidence_key: { in: keys } },
        select: { evidence_key: true },
      })
    : [];
  const removed = new Set(hidden.map((t) => t.evidence_key));
  const changes = new Map(rows.map((r) => [r.evidence_key, r]));
  return (facts: Fact[]) =>
    facts.flatMap((f) => {
      if (f.category === 'action_items' && removed.has(identity(f) ?? '')) return [];
      if (f.category !== 'important_points') return [f];
      const row = changes.get(
        createHash('sha256')
          .update(f.segmentId + f.text)
          .digest('hex'),
      );
      if (!row) return [f];
      if (row.removed_at) return [];
      // Preserve the verbatim source in quote and mark the display annotation.
      return [{ ...f, text: row.text, userEdited: row.text !== f.text }];
    });
}
const active = (user_id: string) => ({
  user_id,
  removed_at: null,
  transcript_segments: {
    user_id,
    transcripts: {
      user_id,
      conversation_recordings: {
        user_id,
        recordings: { user_id, deleted_at: null },
        conversations: { user_id, status: { not: 'deleted' } },
      },
    },
  },
});
export async function points(tx: Tx, user_id: string, q: PointQuery) {
  const p = pagination(q);
  const rows = await tx.important_points.findMany({
    where: {
      ...active(user_id),
      ...p.filter,
      local_date: bounds(q),
      conversation_id: q.conversationId,
      bookmarked: q.bookmarked === undefined ? undefined : q.bookmarked === 'true',
    },
    include: {
      transcript_segments: { include: { transcripts: { select: { recording_id: true } } } },
    },
    ...p.options,
  });
  return p.result(
    rows.map((r) => ({
      id: r.id,
      day: isoDay(r.local_date),
      version: r.revision,
      conversationId: r.conversation_id,
      text: r.text,
      bookmarked: r.bookmarked,
      segmentId: r.source_segment_id,
      transcriptId: r.transcript_segments.transcript_id,
      recordingId: r.transcript_segments.transcripts.recording_id,
      quote: r.transcript_segments.text,
      capture: required(r.transcript_segments.capture_start_at ?? undefined).toISOString(),
    })),
  );
}
export function pointStore(db: PrismaClient) {
  return {
    list: (actor: Principal, q: PointQuery) => asOwner(db, actor, (tx, u) => points(tx, u, q)),
    change: (actor: Principal, id: string, input?: PointEdit) =>
      asOwner(db, actor, async (tx, user_id) => {
        const row = required(
          (await tx.important_points.findFirst({ where: { ...active(user_id), id } })) ?? undefined,
        );
        if (input) same(row.revision, input.version);
        const result = await tx.important_points.update({
          where: { user_id, id },
          data: {
            revision: increment,
            text: input ? input.text : '',
            bookmarked: input?.bookmarked ?? (input ? undefined : false),
            removed_at: input ? undefined : new Date(),
          },
        });
        return { version: result.revision, ok: true };
      }),
  };
}
