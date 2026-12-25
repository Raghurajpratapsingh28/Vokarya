import { createPublicKey, randomBytes, verify } from 'node:crypto';
import type { PrismaClient, devices } from '@prisma/client';
import type { Principal } from '../auth/identity.ts';
import { asOwner, pagination } from '../db/owner.ts';
import { failure } from '../errors.ts';
import type { Page, Pairing, Telemetry } from '../../../contracts/schema.ts';

export function present(row: devices | null) {
  if (!row) throw failure(404, 'not_found');
  return {
    id: row.id,
    name: row.name,
    hardwareId: row.hardware_id,
    state: row.state,
    revision: row.revision,
    pairedAt: row.paired_at.toISOString(),
    revokedAt: row.revoked_at?.toISOString() ?? null,
    unpairedAt: row.unpaired_at?.toISOString() ?? null,
    lastSeenAt: row.last_seen_at?.toISOString() ?? null,
    lastSyncAt: row.last_sync_at?.toISOString() ?? null,
    firmwareVersion: row.firmware_version,
    batteryPercent: row.battery_percent,
    freeBytes: row.free_bytes === null ? null : Number(row.free_bytes),
    reportedRecording: row.reported_recording,
    reportedConnection: row.reported_connection,
  };
}
function message(hardware: string, nonce: string) {
  return `pendant-pair-v1:${hardware}:${nonce}`;
}

export function deviceStore(db: PrismaClient) {
  return {
    challenge(actor: Principal, hardware_id: string) {
      return asOwner(db, actor, async (tx, user_id) => {
        const key = await tx.hardware_keys.findUnique({
          where: { hardware_id, disabled_at: null },
          select: { binding_epoch: true },
        });
        if (!key) throw failure(404, 'not_found');
        await tx.pairing_challenges.deleteMany({
          where: { user_id, OR: [{ hardware_id }, { expires_at: { lte: new Date() } }] },
        });
        const row = await tx.pairing_challenges.create({
          data: {
            user_id,
            session_id: actor.sessionId,
            hardware_id,
            binding_epoch: key.binding_epoch,
            nonce: randomBytes(32).toString('base64url'),
            expires_at: new Date(Date.now() + 120000),
          },
        });
        return {
          id: row.id,
          message: message(row.hardware_id, row.nonce),
          expiresAt: row.expires_at.toISOString(),
        };
      });
    },
    async pair(actor: Principal, input: Pairing) {
      const row = await asOwner(db, actor, async (tx, user_id) => {
        const where = { id: input.challengeId, user_id, session_id: actor.sessionId };
        const c = await tx.pairing_challenges.findUnique({
          where,
          include: { hardware_keys: true },
        });
        if (!c) return null;
        await tx.pairing_challenges.delete({ where });
        if (
          c.expires_at <= new Date() ||
          c.hardware_keys.disabled_at ||
          c.binding_epoch !== c.hardware_keys.binding_epoch
        )
          return null;
        const publicKey = createPublicKey({
          format: 'jwk',
          key: {
            kty: 'OKP',
            crv: 'Ed25519',
            x: Buffer.from(c.hardware_keys.public_key).toString('base64url'),
          },
        });
        const signature = Buffer.from(input.signature, 'base64url');
        if (
          signature.toString('base64url') !== input.signature ||
          !verify(null, Buffer.from(message(c.hardware_id, c.nonce)), publicKey, signature)
        )
          return null;
        const inserted = await tx.devices.createMany({
          data: [{ user_id, hardware_id: c.hardware_id, name: input.name }],
          skipDuplicates: true,
        });
        if (!inserted.count) return 'conflict';
        // Recheck after the unique hardware index has serialized concurrent transfers.
        const active = await tx.hardware_keys.findUnique({
          where: { hardware_id: c.hardware_id, binding_epoch: c.binding_epoch, disabled_at: null },
          select: { hardware_id: true },
        });
        if (!active) throw failure(400, 'invalid_proof');
        return tx.devices.findFirstOrThrow({
          where: { user_id, hardware_id: c.hardware_id, state: 'paired' },
        });
      });
      if (!row) throw failure(400, 'invalid_proof');
      if (row === 'conflict') throw failure(409, 'binding_conflict');
      return present(row);
    },
    list(actor: Principal, page: Page) {
      return asOwner(db, actor, async (tx, user_id) => {
        const { options, filter, result } = pagination(page);
        const rows = await tx.devices.findMany({
          ...options,
          where: { ...filter, user_id, state: { not: 'unpaired' } },
        });
        return result(rows.map(present));
      });
    },
    get(actor: Principal, id: string) {
      return asOwner(db, actor, async (tx, user_id) =>
        present(
          await tx.devices.findUnique({ where: { id, user_id, state: { not: 'unpaired' } } }),
        ),
      );
    },
    status(actor: Principal, id: string, input: Telemetry) {
      return asOwner(db, actor, async (tx, user_id) => {
        const lastSync = input.lastSyncAt ? new Date(input.lastSyncAt) : undefined;
        if (lastSync && lastSync.getTime() > Date.now() + 60000)
          throw failure(400, 'invalid_request');
        const update = await tx.devices.updateMany({
          where: { user_id, id, state: 'paired', hardware_keys: { disabled_at: null } },
          data: {
            last_seen_at: new Date(),
            revision: { increment: 1 },
            last_sync_at: lastSync,
            firmware_version: input.firmwareVersion,
            battery_percent: input.batteryPercent,
            free_bytes: input.freeBytes,
            reported_recording: input.reportedRecording,
            reported_connection: input.reportedConnection,
          },
        });
        if (!update.count) throw failure(404, 'not_found');
        return present(await tx.devices.findUnique({ where: { user_id, id } }));
      });
    },
    remove(actor: Principal, id: string, release: boolean) {
      return asOwner(db, actor, async (tx, user_id) => {
        const now = new Date();
        const updated = await tx.devices.updateMany({
          where: { user_id, id, state: release ? { not: 'unpaired' } : 'paired' },
          data: {
            revision: { increment: 1 },
            state: release ? 'unpaired' : 'revoked',
            revoked_at: now,
            unpaired_at: release ? now : undefined,
          },
        });
        if (!updated.count) throw failure(404, 'not_found');
        return { ok: true };
      });
    },
  };
}
