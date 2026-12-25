import type { PrismaClient } from '@prisma/client';
import type { Fact, Journal, Page } from '../../../contracts/schema.ts';
import type { Principal } from '../auth/identity.ts';
import { asOwner, pagination } from '../db/owner.ts';
import { failure, required } from '../errors.ts';

export function notesStore(db: PrismaClient) {
  return {
    transcript(actor: Principal, recordingId: string) {
      return asOwner(db, actor, async (tx, user_id) => {
        const source = required(
          (await tx.conversation_recordings.findFirst({
            where: {
              user_id,
              recording_id: recordingId,
              transcript_id: { not: null },
              recordings: { user_id, deleted_at: null },
              conversations: { user_id, status: { not: 'deleted' } },
            },
            select: { conversation_id: true, transcript_id: true },
          })) ?? undefined,
        );
        const row = required(
          (await tx.transcripts.findFirst({
            where: {
              user_id,
              id: required(source.transcript_id ?? undefined),
              recording_id: recordingId,
            },
            include: { transcript_segments: { where: { user_id }, orderBy: { ordinal: 'asc' } } },
          })) ?? undefined,
        );
        return {
          id: row.id,
          version: row.version,
          quality: row.status,
          model: row.model_version,
          language: row.language,
          conversationId: source.conversation_id,
          recordingId,
          segments: row.transcript_segments.map((s) => ({
            id: s.id,
            revision: s.revision,
            ordinal: required(s.ordinal ?? undefined),
            text: s.text,
            startMs: s.start_offset_ms,
            endMs: s.end_offset_ms,
            captureStartAt: required(s.capture_start_at ?? undefined).toISOString(),
            captureEndAt: required(s.capture_end_at ?? undefined).toISOString(),
          })),
        };
      });
    },
    correct(actor: Principal, id: string, version: number, text: string) {
      return asOwner(db, actor, async (tx, user_id) => {
        const [r] = await tx.$queryRaw<
          { id: string | null }[]
        >`SELECT correct_segment(${user_id}::uuid,${id}::uuid,${version}::integer,${text}) AS id`;
        if (!r?.id) throw failure(404, 'source_not_current');
        return { id: r.id };
      });
    },
    notes(actor: Principal, id: string, page: Page) {
      return asOwner(db, actor, async (tx, user_id) => {
        const c = required(
          (await tx.conversations.findFirst({
            where: { user_id, id, status: { not: 'deleted' } },
          })) ?? undefined,
        );
        const result = await tx.ai_extractions.findFirst({
          where: { user_id, conversation_id: id, input_version: c.revision, status: 'ready' },
        });
        const p = pagination(page);
        const rows = await tx.$queryRaw<{ id: string; facts: Fact[] }[]>`
      SELECT id,facts FROM current_parts WHERE user_id=${user_id}::uuid AND conversation_id=${id}::uuid
        AND revision=${c.revision} AND (${page.cursor ?? null}::uuid IS NULL OR id>${page.cursor ?? null}::uuid)
        ORDER BY id LIMIT ${p.options.take}`;
        const parts = p.result(rows);
        const title = (result?.structured_result as { title?: { text: string } | null } | null)
          ?.title?.text;
        return {
          id,
          version: c.revision,
          title: c.title || title || '',
          state: result ? 'ready' : 'incomplete',
          nextCursor: parts.nextCursor,
          items: parts.items.flatMap((row) =>
            row.facts.map((f) => ({
              ...f,
              partId: row.id,
              conversationId: id,
              conversationVersion: c.revision,
              extractionId: result?.id ?? null,
            })),
          ),
        };
      });
    },
    journal(actor: Principal, day: string) {
      return asOwner(db, actor, async (tx, user_id) => {
        const local_date = new Date(day);
        const dirty = await tx.journal_dirty.findFirst({
          where: { user_id, local_date, run_at: { lte: new Date() } },
        });
        if (dirty) throw failure(409, 'recomputing');
        const row = required(
          (await tx.daily_journals.findFirst({ where: { user_id, local_date } })) ?? undefined,
        );
        const generated = row.generated as Pick<Journal, 'summary' | 'hours' | 'closed'>;
        return {
          day,
          timezone: row.timezone,
          state: row.processing_state,
          version: row.version,
          edited: !!row.edited_at,
          summary: generated.summary ?? '',
          closed: generated.closed ?? false,
          hours: generated.hours ?? [],
          userContent: row.edited_at ? (row.content as Record<string, unknown>) : null,
        };
      });
    },
    tasks(actor: Principal, page: Page) {
      return asOwner(db, actor, async (tx, user_id) => {
        const p = pagination(page);
        const rows = await tx.tasks.findMany({
          where: {
            user_id,
            ...p.filter,
            OR: [
              { suggestion_kind: null },
              { edited_at: { not: null } },
              { revision: { gt: 1 } },
              { status: { in: ['confirmed', 'completed', 'dismissed'] } },
              {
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
              },
            ],
          },
          include: {
            transcript_segments: {
              select: {
                transcripts: { select: { conversation_recordings: { select: { user_id: true } } } },
              },
            },
          },
          ...p.options,
        });
        return p.result(
          rows.map((r) => ({
            id: r.id,
            title: r.title,
            status: r.status,
            owner: r.owner,
            kind: r.suggestion_kind,
            originalTiming: r.original_timing,
            timezone: r.timezone,
            priority: r.priority,
            sourceSegmentId: r.source_segment_id,
            evidence:
              r.transcript_segments?.transcripts.conversation_recordings?.user_id === user_id
                ? (r.evidence as Fact | null)
                : null,
            dueLocalDate: r.due_local_date?.toISOString().slice(0, 10) ?? null,
            dueThrough: r.due_through?.toISOString().slice(0, 10) ?? null,
            dueAt: r.due_at?.toISOString() ?? null,
            uncertainty: r.timing_uncertainty,
          })),
        );
      });
    },
    usage(actor: Principal) {
      return asOwner(db, actor, async (tx, user_id) => {
        const [row] = await tx.$queryRaw<
          {
            month: string;
            inputTokens: number;
            outputTokens: number;
            chargedMicros: number;
            heldMicros: number;
            paused: boolean;
          }[]
        >`
      SELECT to_char(now() AT TIME ZONE 'UTC','YYYY-MM') AS month,
       coalesce(sum((usage->>'inputs')::bigint),0)::float8 AS "inputTokens",
       coalesce(sum((usage->>'outputs')::bigint),0)::float8 AS "outputTokens",
       coalesce(sum(charged_micros),0)::float8 AS "chargedMicros",
       coalesce(sum(reserved_micros) FILTER(WHERE charged_micros IS NULL),0)::float8 AS "heldMicros",
       EXISTS(SELECT FROM jobs WHERE user_id=${user_id}::uuid AND type='extract' AND status='queued' AND error_code='budget') AS paused
       FROM ai_usage WHERE user_id=${user_id}::uuid AND created_at>=date_trunc('month',now(),'UTC')`;
        return required(row);
      });
    },
  };
}
