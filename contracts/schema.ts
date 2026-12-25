import jobContract from './jobs.json' with { type: 'json' };
import { Type as T, type Static, type TProperties, type TSchema } from '@sinclair/typebox';

export const object = <P extends TProperties>(fields: P) =>
  T.Object(fields, { additionalProperties: false });
export const id = T.String({ format: 'uuid' });
export const time = T.String({ format: 'date-time' });
const email = T.String({ format: 'email', maxLength: 254 });
export const sendCode = object({ email });
export const verifyCode = object({ email, otp: T.String({ pattern: '^[0-9]{8}$' }) });
export const token = object({ token: T.String(), expiresAt: time });
export const ok = object({ ok: T.Boolean() });
export const error = object({ error: T.String() });
export const byId = object({ id });
export const page = object({
  cursor: T.Optional(id),
  limit: T.Optional(T.String({ pattern: '^([1-9]|[1-4][0-9]|50)$' })),
});
export type Page = Static<typeof page>;
export const list = <S extends TSchema>(item: S) =>
  object({ items: T.Array(item), nextCursor: T.Union([id, T.Null()]) });
export const session = object({ id, createdAt: time, expiresAt: time, current: T.Boolean() });
export const me = object({
  id,
  email,
  name: T.String(),
  emailVerified: T.Boolean(),
  revision: T.Integer(),
});
const name = T.String({
  minLength: 1,
  maxLength: 80,
  pattern: '^[^\\x00-\\x1f\\x7f]*\\S[^\\x00-\\x1f\\x7f]*$',
});
export const profile = object({ name });
export const settings = object({
  timezone: T.String({ minLength: 1, maxLength: 64 }),
  language: T.Union([T.Literal('en'), T.Literal('hi'), T.Literal('auto')]),
  recordingAcknowledged: T.Boolean(),
  externalAiOptIn: T.Boolean(),
  notifications: T.Boolean(),
  audioRetentionDays: T.Integer({ minimum: 0, maximum: 3650 }),
  transcriptRetentionDays: T.Integer({ minimum: 1, maximum: 3650 }),
});
export const settingsResult = object({ ...settings.properties, revision: T.Integer() });
export const settingsPatch = T.Partial(settings, { minProperties: 1, additionalProperties: false });
export type SettingsPatch = Static<typeof settingsPatch>;
export const tracking = object({ id, status: T.String(), createdAt: time });
export const deletion = object({ confirm: T.Literal(true) });
export const challengeRequest = object({ hardwareId: id });
export const challenge = object({ id, message: T.String(), expiresAt: time });
export const pairing = object({
  challengeId: id,
  signature: T.String({ pattern: '^[A-Za-z0-9_-]{86}$' }),
  approved: T.Literal(true),
  name,
});
export type Pairing = Static<typeof pairing>;
const battery = T.Integer({ minimum: 0, maximum: 100 });
const bytes = T.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const firmware = T.String({ minLength: 1, maxLength: 64, pattern: '^[a-zA-Z0-9._+-]+$' });
const recording = T.Union(['recording', 'paused', 'stopped', 'unknown'].map((x) => T.Literal(x)));
const connection = T.Union(['connected', 'disconnected', 'unknown'].map((x) => T.Literal(x)));
export const telemetry = T.Partial(
  object({
    batteryPercent: battery,
    freeBytes: bytes,
    firmwareVersion: firmware,
    reportedRecording: recording,
    reportedConnection: connection,
    lastSyncAt: time,
  }),
  { minProperties: 1, additionalProperties: false },
);
export type Telemetry = Static<typeof telemetry>;
const nullable = <S extends TSchema>(value: S) => T.Union([value, T.Null()]);
export const device = object({
  id,
  hardwareId: id,
  name,
  state: T.Union(['paired', 'revoked', 'unpaired'].map((x) => T.Literal(x))),
  pairedAt: time,
  revokedAt: nullable(time),
  unpairedAt: nullable(time),
  lastSeenAt: nullable(time),
  lastSyncAt: nullable(time),
  firmwareVersion: nullable(firmware),
  batteryPercent: nullable(battery),
  freeBytes: nullable(bytes),
  reportedRecording: nullable(recording),
  reportedConnection: nullable(connection),
  revision: T.Integer(),
});

export const chunkLimit = 1024 * 1024;
export const chunkOffset = object({ offset: T.String({ pattern: '^(0|[1-9][0-9]{0,6})$' }) });
export const startClip = object({
  deviceId: id,
  clipId: id,
  sessionId: id,
  sequence: T.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
  captureStartAt: T.String({
    format: 'date-time',
    pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,3})?Z$',
  }),
  captureTimezone: T.String({ maxLength: 64, pattern: '^(UTC|[A-Za-z_+-]+/[A-Za-z0-9_+/-]+)$' }),
  durationMs: T.Integer({ minimum: 1000, maximum: 300000 }),
  codec: T.Union([T.Literal('pcm_s16le'), T.Literal('mulaw')]),
  sizeBytes: T.Integer({ minimum: 1, maximum: 9600044 }),
  sha256: T.String({ pattern: '^[0-9a-f]{64}$' }),
});
export type StartClip = Static<typeof startClip>;
export const clip = object({
  ...startClip.properties,
  id,
  localDate: T.String({ format: 'date' }),
  createdAt: time,
  uploadedBytes: bytes,
  ingestion: T.Union(['uploading', 'expired', 'stored'].map((value) => T.Literal(value))),
  transcription: T.Union(
    ['not_queued', ...jobContract.properties.status.enum].map((value) => T.Literal(value)),
  ),
  aiProcessing: T.Union(
    ['not_requested', ...jobContract.properties.status.enum].map((value) => T.Literal(value)),
  ),
  attempts: T.Integer(),
  nextRunAt: nullable(time),
  errorCode: nullable(T.String()),
  revision: T.Integer(),
});
export const chunkProgress = object({ id, uploadedBytes: bytes });
