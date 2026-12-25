import { type Static, Type as T, type TProperties, type TSchema } from '@sinclair/typebox';
import jobContract from './jobs.json' with { type: 'json' };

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
export const tracking = object({
  id,
  status: T.String(),
  createdAt: time,
  expiresAt: T.Optional(T.Union([time, T.Null()])),
  offlineCleanupPending: T.Optional(T.Boolean()),
});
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
  audioRetained: T.Boolean(),
  transcriptExpired: T.Boolean(),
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

export const transcript = object({
  id,
  version: T.Integer(),
  conversationId: id,
  recordingId: id,
  language: T.String(),
  quality: T.String(),
  model: T.String(),
  segments: T.Array(
    object({
      id,
      ordinal: T.Integer(),
      text: T.String(),
      startMs: T.Integer(),
      endMs: T.Integer(),
      captureStartAt: time,
      captureEndAt: time,
      revision: T.Integer(),
    }),
  ),
});
export const correction = object({
  version: T.Integer({ minimum: 1, maximum: 2147483646 }),
  text: T.String({ minLength: 1, maxLength: 3000, pattern: '^[^\\x00]*\\S[^\\x00]*$' }),
});
export const fact = object({
  category: T.String(),
  userEdited: T.Optional(T.Boolean()),
  text: T.String(),
  quote: T.String(),
  segmentId: id,
  revision: T.Integer(),
  transcriptId: id,
  version: T.Integer(),
  capture: time,
  timezone: T.String(),
  day: T.String(),
  hour: T.Integer(),
  conversationId: id,
  conversationVersion: T.Integer(),
  partId: id,
  extractionId: nullable(id),
  kind: T.Optional(T.String()),
  owner: T.Optional(T.String()),
  priority: T.Optional(T.String()),
  timing: T.Optional(nullable(T.String())),
  date: T.Optional(nullable(T.String())),
  through: T.Optional(nullable(T.String())),
  time: T.Optional(nullable(T.String())),
  instant: T.Optional(nullable(time)),
  uncertainty: T.Optional(nullable(T.String())),
});
export type Fact = Static<typeof fact>;
export const notes = object({
  id,
  version: T.Integer(),
  title: T.String(),
  state: T.String(),
  items: T.Array(fact),
  nextCursor: nullable(id),
});
export const byDay = object({ day: T.String({ format: 'date' }) });
export const candidate = object({
  version: T.Integer(),
  description: nullable(T.String()),
  completedAt: nullable(time),
  evidenceInvalidated: T.Boolean(),
  id,
  title: T.String(),
  owner: T.String(),
  status: T.String(),
  kind: nullable(T.String()),
  originalTiming: nullable(T.String()),
  timezone: nullable(T.String()),
  priority: T.String(),
  sourceSegmentId: nullable(id),
  evidence: nullable(fact),
  dueLocalDate: nullable(T.String()),
  dueThrough: nullable(T.String()),
  dueAt: nullable(time),
  uncertainty: nullable(T.String()),
});
export const journal = object({
  completed: T.Array(candidate),
  upcoming: T.Array(candidate),
  day: T.String(),
  timezone: T.String(),
  state: T.String(),
  version: T.Integer(),
  closed: T.Boolean(),
  summary: T.String(),
  hours: T.Array(
    object({ hour: T.Integer(), timezone: T.String(), version: T.Integer(), items: T.Array(fact) }),
  ),
  edited: T.Boolean(),
  userContent: nullable(T.Record(T.String(), T.Unknown())),
});
export type Journal = Static<typeof journal>;
export const usage = object({
  month: T.String(),
  inputTokens: T.Integer(),
  outputTokens: T.Integer(),
  chargedMicros: T.Integer(),
  heldMicros: T.Integer(),
  paused: T.Boolean(),
});

const day = byDay.properties.day;
const version = correction.properties.version;
const zone = startClip.properties.captureTimezone;
const text = (size: number) => T.String({ maxLength: size, pattern: '^[^\\x00]*\\S[^\\x00]*$' });
const label = text(240);
const keyword = text(128);
const choice = <V extends string>(...values: V[]) => T.Union(values.map((v) => T.Literal(v)));
export const range = object({ ...page.properties, from: T.Optional(day), to: T.Optional(day) });
export type Range = Static<typeof range>;
export const pointQuery = object({
  ...range.properties,
  conversationId: T.Optional(id),
  bookmarked: T.Optional(choice('true', 'false')),
});
export type PointQuery = Static<typeof pointQuery>;
export const point = object({
  id,
  version,
  day,
  conversationId: id,
  text: T.String(),
  bookmarked: T.Boolean(),
  segmentId: id,
  transcriptId: id,
  recordingId: id,
  capture: time,
  quote: T.String(),
});
export const pointEdit = T.Object(
  { version, text: T.Optional(text(2000)), bookmarked: T.Optional(T.Boolean()) },
  { minProperties: 2, additionalProperties: false },
);
export type PointEdit = Static<typeof pointEdit>;
export const editTitle = object({ version, title: label });
export const editJournal = object({
  version,
  text: T.String({ maxLength: 8000, pattern: '^[^\\x00]*$' }),
});
export const checkVersion = object({ version });
export const updated = object({ version });
export const transcriptEdit = object({ ...correction.properties, segmentId: id });
export const conversation = object({
  id,
  title: T.String(),
  titleVersion: version,
  version,
  startsAt: time,
  endsAt: nullable(time),
  state: T.String(),
  aiProcessing: T.String(),
  recordingCount: T.Integer(),
  languages: T.Array(T.String()),
});
export const conversationDetail = object({
  ...conversation.properties,
  sources: T.Array(
    object({
      recordingId: id,
      transcriptId: id,
      version,
      quality: T.String(),
      captureStartAt: time,
      transcription: T.String(),
      aiProcessing: T.String(),
    }),
  ),
});
export const dayEntry = object({
  id,
  day,
  state: T.String(),
  version,
  timezone: zone,
  edited: T.Boolean(),
  summary: T.String(),
});
const priority = choice('low', 'normal', 'high');
const fields = {
  description: T.Optional(nullable(T.String({ maxLength: 3000, pattern: '^[^\\x00]*$' }))),
  owner: T.Optional(text(80)),
  priority: T.Optional(priority),
  deadline: T.Optional(
    nullable(
      object({
        date: day,
        through: T.Optional(day),
        time: T.Optional(T.String({ pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' })),
        timezone: zone,
      }),
    ),
  ),
};
export const newTask = object({ title: label, ...fields });
export const editTask = T.Object(
  {
    version,
    title: T.Optional(label),
    ...fields,
    status: T.Optional(choice('confirmed', 'cancelled', 'completed', 'dismissed')),
    acknowledgeInvalidation: T.Optional(T.Literal(true)),
  },
  { additionalProperties: false, minProperties: 2 },
);
export type NewTask = Static<typeof newTask>;
export type EditTask = Static<typeof editTask>;
export const taskQuery = object({
  ...range.properties,
  priority: T.Optional(priority),
  status: T.Optional(choice('suggested', 'confirmed', 'cancelled', 'completed', 'dismissed')),
  filter: T.Optional(
    choice('today', 'tomorrow', 'this_week', 'upcoming', 'no_date', 'completed', 'candidates'),
  ),
  q: T.Optional(keyword),
});
export type TaskQuery = Static<typeof taskQuery>;
export const schedule = object({ scheduledAt: time, timezone: zone });
export const reschedule = object({ version, ...schedule.properties });
export type Schedule = Static<typeof schedule>;
export const reminder = object({
  id,
  taskId: id,
  version,
  status: T.String(),
  scheduledAt: time,
  timezone: zone,
  sentAt: nullable(time),
  message: T.String(),
});
export const reminderQuery = object({
  ...page.properties,
  taskId: T.Optional(id),
  status: T.Optional(choice('scheduled', 'sent', 'cancelled', 'failed')),
});
export type ReminderQuery = Static<typeof reminderQuery>;
export const home = object({
  day,
  timezone: zone,
  device: nullable(device),
  sync: object({
    uploading: T.Integer(),
    stored: T.Integer(),
    transcribing: T.Integer(),
    extracting: T.Integer(),
    failed: T.Integer(),
  }),
  summary: T.String(),
  state: T.String(),
  highlights: T.Array(point),
  upcoming: T.Array(candidate),
});
const opaque = T.String({ pattern: '^[a-z]+:[0-9a-f-]{36}$' });
export const searchQuery = object({ ...range.properties, cursor: T.Optional(opaque), q: keyword });
export type SearchQuery = Static<typeof searchQuery>;
export const hit = object({
  id,
  kind: T.String(),
  day: nullable(day),
  text: T.String(),
  conversationId: nullable(id),
  recordingId: nullable(id),
});
export const results = object({ items: T.Array(hit), nextCursor: nullable(opaque) });
export const history = object({ version: T.Optional(T.String({ pattern: '^[1-9][0-9]{0,8}$' })) });
export const issueGrant = object({ format: choice('markdown', 'json'), day: T.Optional(day) });
export type Grant = Static<typeof issueGrant>;
export const ticket = object({ token: T.String(), expiresAt: time });
export const download = object({
  token: T.String({ pattern: '^[A-Za-z0-9_-]{43}$' }),
  cursor: T.Optional(T.String({ pattern: '^[a-z]+:[0-9a-f-]{36}$' })),
});
export const removal = object({
  ok: T.Boolean(),
  removalId: id,
  offlineCleanupPending: T.Boolean(),
});
export const removalState = object({
  id,
  kind: T.String(),
  targetId: id,
  status: T.String(),
  createdAt: time,
  completedAt: nullable(time),
  offlineCleanupPending: T.Boolean(),
});

export const conversationText = object({ ...list(transcript).properties, version });
