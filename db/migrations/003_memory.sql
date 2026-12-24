CREATE TABLE recordings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE, device_id uuid NOT NULL,
  clip_id text NOT NULL CHECK (length(clip_id) BETWEEN 1 AND 128),
  sequence bigint NOT NULL CHECK (sequence >= 0),
  capture_start_at timestamptz NOT NULL, capture_timezone text NOT NULL, local_date date NOT NULL,
  duration_ms integer NOT NULL CHECK (duration_ms > 0), codec text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
  storage_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'stored' CHECK (status IN ('stored','transcribing','ready','failed','deleted')),
  revision integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  FOREIGN KEY (user_id, device_id) REFERENCES devices(user_id,id) ON DELETE CASCADE,
  UNIQUE (device_id,clip_id), UNIQUE (user_id,id)
);
CREATE INDEX recordings_timeline ON recordings(user_id,capture_start_at,id);
CREATE INDEX recordings_day ON recordings(user_id,local_date);
CREATE TABLE transcripts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
  recording_id uuid NOT NULL, model_version text NOT NULL, language text NOT NULL,
  status text NOT NULL CHECK (status IN ('ready','incomplete','blank','low_quality','failed')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0), created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id,recording_id) REFERENCES recordings(user_id,id) ON DELETE CASCADE,
  UNIQUE (recording_id,version), UNIQUE (user_id,id)
);
CREATE TABLE transcript_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
  transcript_id uuid NOT NULL, start_offset_ms integer NOT NULL CHECK (start_offset_ms >= 0),
  end_offset_ms integer NOT NULL CHECK (end_offset_ms > start_offset_ms),
  text text NOT NULL, speaker_label text, revision integer NOT NULL DEFAULT 1,
  FOREIGN KEY (user_id,transcript_id) REFERENCES transcripts(user_id,id) ON DELETE CASCADE,
  UNIQUE(user_id,id)
);
CREATE INDEX segments_order ON transcript_segments(transcript_id,start_offset_ms);
CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  title text NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz CHECK (ends_at >= starts_at),
  status text NOT NULL CHECK (status IN ('open','ready','incomplete','deleted')),
  revision integer NOT NULL DEFAULT 1, UNIQUE(user_id,id)
);
CREATE INDEX conversations_timeline ON conversations(user_id, starts_at, id);
CREATE TABLE conversation_recordings (
  user_id uuid NOT NULL, conversation_id uuid NOT NULL, recording_id uuid NOT NULL,
  PRIMARY KEY (conversation_id,recording_id),
  FOREIGN KEY (user_id,conversation_id) REFERENCES conversations(user_id,id) ON DELETE CASCADE,
  FOREIGN KEY (user_id,recording_id) REFERENCES recordings(user_id,id) ON DELETE CASCADE
);
CREATE INDEX conversation_source ON conversation_recordings(recording_id);
CREATE TABLE ai_extractions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, conversation_id uuid NOT NULL,
  input_version integer NOT NULL CHECK (input_version>0), model text NOT NULL, prompt_version text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','ready','failed','invalidated')),
  structured_result jsonb, token_usage jsonb, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id,conversation_id) REFERENCES conversations(user_id,id) ON DELETE CASCADE,
  UNIQUE(conversation_id,input_version,model,prompt_version), UNIQUE(user_id,id)
);
CREATE TABLE daily_journals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  local_date date NOT NULL, timezone text NOT NULL, content jsonb NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 1 CHECK (version>0), edited_at timestamptz,
  processing_state text NOT NULL CHECK (processing_state IN ('pending','incomplete','ready','failed')),
  UNIQUE(user_id,local_date)
);
CREATE TABLE important_points (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, conversation_id uuid NOT NULL,
  local_date date NOT NULL, text text NOT NULL, source_segment_id uuid NOT NULL,
  bookmarked boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 1,
  FOREIGN KEY (user_id,conversation_id) REFERENCES conversations(user_id,id) ON DELETE CASCADE,
  FOREIGN KEY (user_id,source_segment_id) REFERENCES transcript_segments(user_id,id) ON DELETE CASCADE
);
CREATE INDEX points_day ON important_points(user_id,local_date);
CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  title text NOT NULL, description text, owner text NOT NULL DEFAULT 'unknown',
  due_at timestamptz, due_local_date date, timezone text, timing_uncertainty text, original_timing text,
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  status text NOT NULL CHECK (status IN ('suggested','confirmed','completed','dismissed','cancelled')),
  source_segment_id uuid, extraction_id uuid, evidence_key text, revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id,source_segment_id) REFERENCES transcript_segments(user_id,id),
  FOREIGN KEY (user_id,extraction_id) REFERENCES ai_extractions(user_id,id),
  UNIQUE(user_id,evidence_key), UNIQUE(user_id,id)
);
CREATE INDEX tasks_due ON tasks(user_id,status,due_local_date,id);
CREATE TABLE reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, task_id uuid NOT NULL,
  scheduled_at timestamptz NOT NULL, status text NOT NULL CHECK (status IN ('scheduled','sent','cancelled','failed')),
  dedupe_key text NOT NULL, revision integer NOT NULL DEFAULT 1,
  FOREIGN KEY (user_id,task_id) REFERENCES tasks(user_id,id) ON DELETE CASCADE,
  UNIQUE(user_id,dedupe_key), UNIQUE(task_id,scheduled_at)
);
CREATE INDEX reminders_due ON reminders(scheduled_at) WHERE status='scheduled';

-- Only 001 predates the owner and target tables. Preserve unresolvable historical
-- rows in place. NOT VALID still checks every new reference.
ALTER TABLE jobs
  ADD COLUMN revision integer NOT NULL DEFAULT 1,
  ADD COLUMN recording_id uuid GENERATED ALWAYS AS (CASE WHEN type='transcribe' THEN target_id END) STORED,
  ADD COLUMN conversation_id uuid GENERATED ALWAYS AS (CASE WHEN type='extract' THEN target_id END) STORED;
ALTER TABLE jobs ADD CONSTRAINT jobs_owner FOREIGN KEY(user_id) REFERENCES users ON DELETE CASCADE NOT VALID;
ALTER TABLE jobs ADD CONSTRAINT jobs_recording FOREIGN KEY(user_id,recording_id)
  REFERENCES recordings(user_id,id) ON DELETE CASCADE NOT VALID;
ALTER TABLE jobs ADD CONSTRAINT jobs_conversation FOREIGN KEY(user_id,conversation_id)
  REFERENCES conversations(user_id,id) ON DELETE CASCADE NOT VALID;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM jobs) THEN
    ALTER TABLE jobs VALIDATE CONSTRAINT jobs_owner;
    ALTER TABLE jobs VALIDATE CONSTRAINT jobs_recording;
    ALTER TABLE jobs VALIDATE CONSTRAINT jobs_conversation;
  END IF;
END $$;
CREATE INDEX jobs_target ON jobs(user_id,target_id);
-- No content grants until ingestion and the worker have their own access policies.
