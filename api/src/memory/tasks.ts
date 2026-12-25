import { Prisma, type PrismaClient, type tasks } from '@prisma/client';
import type { EditTask, Fact, NewTask, TaskQuery } from '../../../contracts/schema.ts';
import type { Principal } from '../auth/identity.ts';
import { asOwner, pagination } from '../db/owner.ts';
import { failure, required } from '../errors.ts';
import {
  bounds,
  increment,
  instant,
  isoDay,
  localDay,
  same,
  shift,
  type Tx,
  today,
} from './common.ts';

export function visible(user_id: string): Prisma.tasksWhereInput {
  return {
    user_id,
    removed_at: null,
    OR: [
      { suggestion_kind: null },
      { revision: { gt: 1 } },
      { edited_at: { not: null } },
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
  };
}
export function taskView(t: tasks) {
  const raw = t.evidence as (Fact & { key?: string }) | null;
  const evidence = raw ? { ...raw } : null;
  if (evidence) delete evidence.key;
  return {
    id: t.id,
    version: t.version,
    title: t.title,
    description: t.description,
    owner: t.owner,
    status: t.status,
    priority: t.priority,
    completedAt: t.completed_at?.toISOString() ?? null,
    evidenceInvalidated: !!t.invalidated_at,
    kind: t.suggestion_kind,
    sourceSegmentId: t.source_segment_id,
    evidence: t.source_segment_id ? evidence : null,
    originalTiming: t.original_timing,
    timezone: t.timezone,
    dueAt: t.due_at?.toISOString() ?? null,
    dueLocalDate: t.due_local_date ? isoDay(t.due_local_date) : null,
    dueThrough: t.due_through ? isoDay(t.due_through) : null,
    uncertainty: t.timing_uncertainty,
  };
}
function fields(input: EditTask | NewTask) {
  const d = input.deadline;
  if (d) {
    localDay(d.timezone);
    if (d.through && (d.through < d.date || d.time)) throw failure(400, 'invalid_window');
  }
  return {
    title: input.title,
    owner: input.owner,
    description: input.description,
    priority: input.priority,
    ...(d === undefined
      ? {}
      : {
          due_at: d?.time ? instant(d.date, d.time, d.timezone) : null,
          due_local_date: d ? new Date(d.date) : null,
          due_through: d?.through ? new Date(d.through) : null,
          timezone: d?.timezone ?? null,
          timing_uncertainty: d?.through ? 'window' : null,
        }),
  };
}
export async function findTask(tx: Tx, user_id: string, id: string) {
  return required((await tx.tasks.findFirst({ where: { ...visible(user_id), id } })) ?? undefined);
}
export async function agenda(tx: Tx, user_id: string, day: string) {
  const where = visible(user_id);
  const zone = (await today(tx, user_id)).timezone;
  const [upcoming, completed] = await Promise.all([
    tx.tasks.findMany({
      where: {
        ...where,
        status: 'confirmed',
        AND: [
          {
            OR: [
              { due_local_date: { gte: new Date(day) } },
              { due_through: { gte: new Date(day) } },
            ],
          },
        ],
      },
      orderBy: [{ due_local_date: 'asc' }, { due_at: 'asc' }, { id: 'asc' }],
      take: 10,
    }),
    tx.$queryRaw<
      tasks[]
    >`SELECT * FROM tasks WHERE user_id=${user_id}::uuid AND removed_at IS NULL AND status='completed'
 AND (completed_at AT TIME ZONE ${zone})::date=${day}::date ORDER BY completed_at,id LIMIT 50`,
  ]);
  return { upcoming: upcoming.map(taskView), completed: completed.map(taskView) };
}
export function taskStore(db: PrismaClient) {
  return {
    list(actor: Principal, q: TaskQuery) {
      return asOwner(db, actor, async (tx, user_id) => {
        const p = pagination(q);
        const { day } = await today(tx, user_id);
        const and: Prisma.tasksWhereInput[] = [];
        const range = bounds(q);
        if (q.from || q.to) and.push({ due_local_date: range });
        if (q.q) {
          const search = { contains: q.q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
          and.push({ OR: [{ title: search }, { description: search }, { owner: search }] });
        }
        if (q.filter === 'completed') and.push({ status: 'completed' });
        else if (q.filter === 'candidates') and.push({ status: 'suggested' });
        else if (q.filter) {
          and.push({ status: 'confirmed' });
          if (q.filter === 'no_date') and.push({ due_local_date: null });
          else {
            const start = shift(
              day,
              q.filter === 'tomorrow'
                ? 1
                : q.filter === 'this_week'
                  ? -((new Date(day).getUTCDay() + 6) % 7)
                  : 0,
            );
            const end =
              q.filter === 'upcoming' ? null : shift(start, q.filter === 'this_week' ? 6 : 0);
            and.push({
              OR: [
                { due_local_date: { gte: new Date(start) } },
                { due_through: { gte: new Date(start) } },
              ],
            });
            if (end) and.push({ due_local_date: { lte: new Date(end) } });
          }
        }
        const items = await tx.tasks.findMany({
          where: {
            ...visible(user_id),
            ...p.filter,
            priority: q.priority,
            status: q.status,
            AND: and,
          },
          ...p.options,
        });
        return p.result(items.map(taskView));
      });
    },
    read: (actor: Principal, id: string) =>
      asOwner(db, actor, async (tx, u) => taskView(await findTask(tx, u, id))),
    create: (actor: Principal, input: NewTask) =>
      asOwner(db, actor, async (tx, user_id) =>
        taskView(
          await tx.tasks.create({
            data: {
              ...fields(input),
              title: input.title,
              user_id,
              status: 'confirmed',
              edited_at: new Date(),
            },
          }),
        ),
      ),
    edit(actor: Principal, id: string, input: EditTask) {
      return asOwner(db, actor, async (tx, user_id) => {
        const task = await findTask(tx, user_id, id);
        same(task.version, input.version);
        const status = input.status ?? task.status;
        if (
          status !== task.status &&
          !(
            (task.status === 'suggested' &&
              ['confirmed', 'dismissed', 'cancelled'].includes(status)) ||
            (task.status === 'confirmed' && ['completed', 'cancelled'].includes(status)) ||
            (['cancelled', 'completed', 'dismissed'].includes(task.status) &&
              status === 'confirmed')
          )
        )
          throw failure(409, 'invalid_transition');
        if (task.invalidated_at && !input.acknowledgeInvalidation && input.status === 'confirmed')
          throw failure(409, 'source_invalidated');
        const now = new Date();
        return taskView(
          await tx.tasks.update({
            where: { id, user_id },
            data: {
              ...fields(input),
              status,
              invalidated_at: input.acknowledgeInvalidation ? null : undefined,
              completed_at: status === 'completed' ? (task.completed_at ?? now) : null,
              edited_at: now,
              updated_at: now,
              revision: increment,
            },
          }),
        );
      });
    },
    remove(actor: Principal, id: string) {
      return asOwner(db, actor, async (tx, user_id) => {
        await findTask(tx, user_id, id);
        await tx.tasks.update({
          where: { id, user_id },
          data: {
            removed_at: new Date(),
            edited_at: new Date(),
            revision: increment,
            status: 'cancelled',
            title: '',
            owner: 'unknown',
            description: null,
            evidence: Prisma.DbNull,
            due_at: null,
            due_local_date: null,
            due_through: null,
            timezone: null,
            completed_at: null,
            timing_uncertainty: null,
            source_segment_id: null,
            extraction_id: null,
            original_timing: null,
          },
        });
        return { ok: true };
      });
    },
  };
}
