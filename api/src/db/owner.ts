import type { PrismaClient, Prisma } from '@prisma/client';
import type { Principal } from '../auth/identity.ts';
import type { Page } from '../../../contracts/schema.ts';
import { failure } from '../errors.ts';

// Serialize account actions with revocation. The principal never comes from request data.
export function asOwner<T>(
  db: PrismaClient,
  actor: Principal,
  operation: (tx: Prisma.TransactionClient, owner: string) => Promise<T>,
) {
  return db.$transaction(async (tx) => {
    const [user] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM users WHERE id=${actor.userId}::uuid AND deletion_requested_at IS NULL FOR UPDATE`;
    if (
      !user ||
      !(await tx.sessions.findUnique({
        where: { id: actor.sessionId, user_id: user.id, expires_at: { gt: new Date() } },
        select: { id: true },
      }))
    )
      throw failure(401, 'unauthorized');
    return operation(tx, user.id);
  });
}

export function pagination(page: Page) {
  const size = Number(page.limit ?? 20);
  return {
    filter: { id: page.cursor ? { gt: page.cursor } : undefined },
    options: { orderBy: { id: 'asc' as const }, take: size + 1 },
    result<T extends { id: string }>(rows: T[]) {
      return {
        items: rows.slice(0, size),
        nextCursor: rows.length > size ? (rows[size - 1]?.id ?? null) : null,
      };
    },
  };
}

export function requireFresh(actor: Principal) {
  if (Date.now() - actor.createdAt.getTime() > 300000)
    throw failure(403, 'reauthentication_required');
}
