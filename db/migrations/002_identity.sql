-- Better Auth mappings are explicit in api/src/auth/identity.ts.
ALTER ROLE pendant_api CONNECTION LIMIT 6;
ALTER ROLE pendant_api SET timezone TO 'UTC';
ALTER ROLE pendant_api SET idle_in_transaction_session_timeout TO '10s';

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) <= 254),
  email_verified boolean NOT NULL DEFAULT false,
  name text NOT NULL DEFAULT '' CHECK (length(name) <= 100),
  image text,
  deletion_requested_at timestamptz,
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  ip_address text, user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, id)
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
-- The adapter loads linked identities on lookup even for email-only sign-in.
CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  provider_id text NOT NULL, account_id text NOT NULL,
  access_token text, refresh_token text, id_token text, scope text, password text,
  access_token_expires_at timestamptz, refresh_token_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, account_id)
);
CREATE INDEX accounts_owner ON accounts(user_id);
CREATE TABLE verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier text NOT NULL UNIQUE, value text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verifications_expiry ON verifications(expires_at);
CREATE TABLE otp_limits (
  bucket text PRIMARY KEY, window_start timestamptz NOT NULL,
  last_sent timestamptz NOT NULL, deliveries integer NOT NULL CHECK (deliveries BETWEEN 1 AND 5)
);
CREATE INDEX otp_limits_expiry ON otp_limits(last_sent);

CREATE TABLE user_settings (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  language text NOT NULL DEFAULT 'auto' CHECK (language IN ('hi','en','auto')),
  recording_acknowledged boolean NOT NULL DEFAULT false,
  external_ai_opt_in boolean NOT NULL DEFAULT false,
  notifications boolean NOT NULL DEFAULT false,
  audio_retention_days integer NOT NULL DEFAULT 7 CHECK (audio_retention_days BETWEEN 0 AND 3650),
  transcript_retention_days integer NOT NULL DEFAULT 365 CHECK (transcript_retention_days BETWEEN 1 AND 3650),
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION initialize_settings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.user_settings(user_id) VALUES (NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER new_user AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION initialize_settings();

CREATE TABLE hardware_keys (
  hardware_id uuid PRIMARY KEY,
  public_key bytea NOT NULL UNIQUE CHECK (octet_length(public_key) = 32),
  disabled_at timestamptz
);
CREATE TABLE pairing_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL, session_id uuid NOT NULL,
  hardware_id uuid NOT NULL REFERENCES hardware_keys,
  nonce text NOT NULL UNIQUE, issued_at timestamptz NOT NULL DEFAULT clock_timestamp(), expires_at timestamptz NOT NULL,
  FOREIGN KEY (user_id,session_id) REFERENCES sessions(user_id,id) ON DELETE CASCADE,
  UNIQUE (user_id,hardware_id)
);
CREATE INDEX pairing_expiry ON pairing_challenges(expires_at);
CREATE INDEX pairing_hardware ON pairing_challenges(hardware_id);
CREATE TABLE devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  hardware_id uuid NOT NULL REFERENCES hardware_keys,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  state text NOT NULL DEFAULT 'paired' CHECK (state IN ('paired','revoked','unpaired')),
  paired_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz, unpaired_at timestamptz,
  last_seen_at timestamptz, last_sync_at timestamptz,
  firmware_version text CHECK (length(firmware_version) <= 64),
  battery_percent integer CHECK (battery_percent BETWEEN 0 AND 100),
  free_bytes bigint CHECK (free_bytes BETWEEN 0 AND 9007199254740991),
  reported_recording text CHECK (reported_recording IN ('recording','paused','stopped','unknown')),
  reported_connection text CHECK (reported_connection IN ('connected','disconnected','unknown')),
  revision integer NOT NULL DEFAULT 1,
  CHECK ((state='unpaired') = (unpaired_at IS NOT NULL)),
  CHECK ((state='paired') = (revoked_at IS NULL)),
  UNIQUE(user_id,id)
);
CREATE UNIQUE INDEX one_active_pendant ON devices(user_id) WHERE state='paired';
CREATE UNIQUE INDEX reserved_hardware ON devices(hardware_id) WHERE state <> 'unpaired';

CREATE TABLE export_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','ready','expired','cancelled','failed')),
  storage_key text UNIQUE, expires_at timestamptz, error_code text,
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX exports_owner ON export_requests(user_id,id);
CREATE UNIQUE INDEX one_pending_export ON export_requests(user_id) WHERE status IN ('pending','running');
CREATE TABLE deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE REFERENCES users ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','complete','failed')),
  requested_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
  backup_purge_after timestamptz, error_code text, revision integer NOT NULL DEFAULT 1
);

GRANT SELECT, INSERT ON users, user_settings, devices, export_requests, deletion_requests TO pendant_api;
GRANT UPDATE (name, email_verified, deletion_requested_at, revision, updated_at) ON users TO pendant_api;
GRANT UPDATE ON user_settings, devices, export_requests TO pendant_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions, verifications, otp_limits, pairing_challenges TO pendant_api;
GRANT SELECT ON accounts, hardware_keys TO pendant_api;
