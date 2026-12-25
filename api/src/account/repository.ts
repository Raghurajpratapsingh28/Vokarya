import type { PrismaClient, export_requests } from '@prisma/client';
import type { Principal } from '../auth/identity.ts';
import { asOwner, pagination, requireFresh } from '../db/owner.ts';
import { failure, required } from '../errors.ts';
import type { Page, SettingsPatch } from '../../../contracts/schema.ts';

function tracking(row: export_requests) {
  return {
    id: row.id,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at?.toISOString() ?? null,
  };
}

export function accountStore(db: PrismaClient) {
  return {
    profile(actor: Principal, name?: string) {
      return asOwner(db, actor, async (tx, id) => {
        const select = {
          id: true,
          name: true,
          email: true,
          email_verified: true,
          revision: true,
        } as const;
        const row =
          name === undefined
            ? await tx.users.findUniqueOrThrow({ where: { id }, select })
            : await tx.users.update({
                where: { id },
                data: { name, updated_at: new Date(), revision: { increment: 1 } },
                select,
              });
        return {
          id: row.id,
          email: row.email,
          name: row.name,
          emailVerified: row.email_verified,
          revision: row.revision,
        };
      });
    },
    settings(actor: Principal, patch?: SettingsPatch) {
      if (patch?.timezone) {
        try {
          new Intl.DateTimeFormat('en', { timeZone: patch.timezone });
        } catch {
          throw failure(400, 'invalid_request');
        }
        if (!/^(UTC|[a-zA-Z_+-]+\/[a-zA-Z0-9_+/-]+)$/.test(patch.timezone))
          throw failure(400, 'invalid_request');
      }
      return asOwner(db, actor, async (tx, user_id) => {
        const row = patch
          ? await tx.user_settings.update({
              where: { user_id },
              data: {
                revision: { increment: 1 },
                updated_at: new Date(),
                language: patch.language,
                timezone: patch.timezone,
                recording_acknowledged: patch.recordingAcknowledged,
                external_ai_opt_in: patch.externalAiOptIn,
                notifications: patch.notifications,
                audio_retention_days: patch.audioRetentionDays,
                transcript_retention_days: patch.transcriptRetentionDays,
              },
            })
          : await tx.user_settings.findUniqueOrThrow({ where: { user_id } });
        return {
          timezone: row.timezone,
          language: row.language as 'auto' | 'hi' | 'en',
          revision: row.revision,
          notifications: row.notifications,
          recordingAcknowledged: row.recording_acknowledged,
          externalAiOptIn: row.external_ai_opt_in,
          audioRetentionDays: row.audio_retention_days,
          transcriptRetentionDays: row.transcript_retention_days,
        };
      });
    },
    sessions(actor: Principal, page: Page) {
      return asOwner(db, actor, async (tx, user_id) => {
        const { options, filter, result } = pagination(page);
        const rows = await tx.sessions.findMany({
          ...options,
          where: { user_id, ...filter, expires_at: { gt: new Date() } },
          select: { id: true, expires_at: true, created_at: true },
        });
        return result(
          rows.map((s) => ({
            id: s.id,
            current: s.id === actor.sessionId,
            createdAt: s.created_at.toISOString(),
            expiresAt: s.expires_at.toISOString(),
          })),
        );
      });
    },
    revoke(actor: Principal, id: string) {
      return asOwner(db, actor, async (tx, user_id) => {
        const removed = await tx.sessions.deleteMany({ where: { user_id, id } });
        if (!removed.count) throw failure(404, 'not_found');
        return { ok: true };
      });
    },
    requestExport(actor: Principal) {
      requireFresh(actor);
      return asOwner(db, actor, async (tx, user_id) => {
        await tx.export_requests.updateMany({
          where: { user_id, status: 'pending', created_at: { lt: new Date(Date.now() - 900000) } },
          data: { status: 'expired' },
        });
        const existing = await tx.export_requests.findFirst({
          where: { user_id, status: { in: ['pending', 'running'] } },
        });
        return tracking(existing ?? (await tx.export_requests.create({ data: { user_id } })));
      });
    },
    exportStatus(actor: Principal, id: string) {
      return asOwner(db, actor, async (tx, user_id) =>
        tracking(
          required((await tx.export_requests.findUnique({ where: { id, user_id } })) ?? undefined),
        ),
      );
    },
    deleteAccount(actor: Principal) {
      requireFresh(actor);
      return asOwner(db, actor, async (tx, user_id) => {
        const now = new Date();
        const row = await tx.deletion_requests.create({ data: { user_id } });
        await tx.users.update({
          where: { id: user_id },
          data: { deletion_requested_at: now, revision: { increment: 1 }, updated_at: now },
        });
        await tx.user_settings.update({
          where: { user_id },
          data: {
            notifications: false,
            external_ai_opt_in: false,
            recording_acknowledged: false,
            updated_at: now,
            revision: { increment: 1 },
          },
        });
        await tx.recordings.updateMany({
          where: { user_id, capture_session_id: { not: null }, deleted_at: null },
          data: {
            status: 'deleted',
            deleted_at: now,
            touched_at: now,
            ai_status: 'cancelled',
            revision: { increment: 1 },
          },
        });
        await tx.export_requests.updateMany({
          where: { user_id, status: { in: ['ready', 'pending', 'running'] } },
          data: {
            status: 'cancelled',
            grant_hash: null,
            session_id: null,
            updated_at: now,
            revision: { increment: 1 },
          },
        });
        await tx.devices.updateMany({
          where: { user_id, state: { not: 'unpaired' } },
          data: {
            state: 'unpaired',
            revoked_at: now,
            unpaired_at: now,
            revision: { increment: 1 },
          },
        });
        await tx.sessions.deleteMany({ where: { user_id } });
        return {
          id: row.id,
          status: row.status,
          offlineCleanupPending: true,
          createdAt: row.requested_at.toISOString(),
        };
      });
    },
  };
}
