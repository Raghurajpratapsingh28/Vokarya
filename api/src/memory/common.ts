import type { Prisma } from '@prisma/client';
import type { Range } from '../../../contracts/schema.ts';
import { failure } from '../errors.ts';
export type Tx = Prisma.TransactionClient;
export const increment = { increment: 1 };
export function same(current: number, expected: number) {
  if (current !== expected) throw failure(409, 'version_conflict');
}
export function bounds(q: Range) {
  if (q.from && q.to && q.from > q.to) throw failure(400, 'invalid_range');
  return { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined };
}
export const isoDay = (v: Date) => v.toISOString().slice(0, 10);
export function localDay(zone: string, instant = new Date()) {
  try {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(instant);
  } catch {
    throw failure(400, 'invalid_timezone');
  }
}
export const shift = (day: string, n: number) => isoDay(new Date(Date.parse(day) + n * 86400000));
export async function today(tx: Tx, user_id: string) {
  const { timezone } = await tx.user_settings.findUniqueOrThrow({ where: { user_id } });
  return { day: localDay(timezone), timezone };
}
// Sample both sides of a transition. Only accept a unique wall time that
// round-trips through the supplied IANA zone (including non-hour offsets).
export function instant(day: string, time: string, zone: string) {
  localDay(zone);
  const fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const wall = (ms: number) => Date.parse(`${fmt.format(new Date(ms)).replace(' ', 'T')}:00Z`);
  const target = Date.parse(`${day}T${time}:00Z`);
  const options = new Set<number>();
  for (const delta of [-86400000, 0, 86400000]) {
    const ref = target + delta;
    const candidate = target + ref - wall(ref);
    if (wall(candidate) === target) options.add(candidate);
  }
  const [value] = options;
  if (options.size !== 1 || value === undefined) throw failure(400, 'ambiguous_local_time');
  return new Date(value);
}
export function pageBy<T extends { id: string }>(rows: T[], q: Range) {
  const count = Number(q.limit ?? 20);
  return {
    items: rows.slice(0, count),
    nextCursor: rows.length > count ? (rows[count - 1]?.id ?? null) : null,
  };
}
