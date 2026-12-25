import type { PrismaClient } from '@prisma/client';
import { increment } from './common.ts';

export type Scan = { after?: string; retention?: string };
// Record the deletion intent before any unlink. Re-read preferences under
// the same owner lock used by the API, inference and journal projections.
export async function expire(db: PrismaClient, scan: Scan = {}) {
  const due = await db.$queryRaw<{ id: string; user_id: string }[]>`
 SELECT r.id,r.user_id FROM recordings r JOIN user_settings s USING(user_id)
 WHERE r.deleted_at IS NULL AND r.status='stored' AND r.capture_session_id IS NOT NULL
 AND r.id>coalesce(${scan.retention ?? null}::uuid,'00000000-0000-0000-0000-000000000000')
 AND ((r.audio_expired_at IS NULL AND r.created_at+s.audio_retention_days*interval '1 day'<=now())
 OR (r.transcript_expired_at IS NULL AND r.created_at+s.transcript_retention_days*interval '1 day'<=now()))
 AND EXISTS(SELECT FROM jobs WHERE user_id=r.user_id AND recording_id=r.id AND status='succeeded')
 ORDER BY r.id LIMIT 32`;
  scan.retention = due.length === 32 ? due.at(-1)?.id : undefined;
  for (const { id, user_id } of due) {
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id=${user_id}::uuid FOR UPDATE`;
      const row = await tx.recordings.findFirst({
        where: {
          id,
          user_id,
          status: 'stored',
          deleted_at: null,
          jobs: { some: { user_id, status: 'succeeded', type: 'transcribe' } },
        },
      });
      if (!row) return;
      const s = await tx.user_settings.findUniqueOrThrow({ where: { user_id } });
      const elapsed = Date.now() - row.created_at.getTime();
      const audio = !row.audio_expired_at && elapsed >= s.audio_retention_days * 86400000;
      const transcript =
        !row.transcript_expired_at && elapsed >= s.transcript_retention_days * 86400000;
      if (audio || transcript)
        await tx.recordings.update({
          where: { user_id, id },
          data: {
            audio_expired_at: audio ? new Date() : undefined,
            transcript_expired_at: transcript ? new Date() : undefined,
            ai_status: transcript ? 'cancelled' : undefined,
            revision: increment,
          },
        });
    });
  }
  await db.export_requests.updateMany({
    where: {
      status: { in: ['pending', 'ready'] },
      OR: [
        { expires_at: { lte: new Date() } },
        { created_at: { lte: new Date(Date.now() - 900000) } },
      ],
    },
    data: { status: 'expired', grant_hash: null, session_id: null, revision: increment },
  });
  await db.verifications.deleteMany({ where: { expires_at: { lte: new Date() } } });
  await db.otp_limits.deleteMany({ where: { last_sent: { lt: new Date(Date.now() - 86400000) } } });
}
export async function finishCleanup(db: PrismaClient) {
  await db.$executeRaw`UPDATE removal_log l SET completed_at=clock_timestamp()
 WHERE l.completed_at IS NULL AND NOT EXISTS(SELECT FROM recordings r WHERE r.user_id=l.user_id AND r.id=ANY(l.recording_ids) AND r.purged_at IS NULL)`;
  const ready = await db.$queryRaw<
    { user_id: string }[]
  >`SELECT user_id FROM deletion_requests d WHERE d.status='pending'
 AND user_id IS NOT NULL AND NOT EXISTS(SELECT FROM recordings r WHERE r.user_id=d.user_id AND r.purged_at IS NULL)
 ORDER BY requested_at LIMIT 8`;
  for (const { user_id } of ready) await db.$queryRaw`SELECT complete_erasure(${user_id}::uuid)`;
}
