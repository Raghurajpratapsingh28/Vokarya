#!/bin/sh
set -eu
if [ "${PENDANT_MIGRATION_READY:-}" != 1 ]; then
  cd "$(dirname "$0")/.."
  exec node --experimental-strip-types scripts/migrate.ts
fi
cd "$(dirname "$0")"
umask 077
batch=$(mktemp)
trap 'rm -f "$batch"' EXIT
cat > "$batch" <<'SQL'
SET LOCAL lock_timeout = '10s';
SELECT pg_advisory_xact_lock(170501);
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SELECT NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pendant_api') AS create_role \gset
\if :create_role
  \set with_login `printenv PENDANT_CREATE_LOGIN`
  \if :with_login
    \set api_password `printenv PENDANT_ROLE_PASSWORD`
    CREATE ROLE pendant_api LOGIN PASSWORD :'api_password';
  \else
    CREATE ROLE pendant_api NOLOGIN;
  \endif
\endif
CREATE TABLE IF NOT EXISTS public.schema_migrations (
  version text PRIMARY KEY,
  checksum text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE TEMP TABLE manifest (version text PRIMARY KEY, checksum text NOT NULL) ON COMMIT DROP;
SQL
for file in migrations/*.sql; do
  name=${file##*/}
  printf '%s\n' "$name" | grep -Eq '^[0-9]{3}_[a-z0-9_]+\.sql$' || exit 1
  if command -v sha256sum >/dev/null; then hash=$(sha256sum "$file"); else hash=$(shasum -a 256 "$file"); fi
  printf "INSERT INTO manifest VALUES ('%s', '%s');\n" "$name" "${hash%% *}" >> "$batch"
done
cat >> "$batch" <<'SQL'
DO $$
BEGIN
  IF EXISTS (SELECT version, checksum FROM public.schema_migrations
             EXCEPT SELECT version, checksum FROM manifest) THEN
    RAISE EXCEPTION 'Missing or modified applied migration';
  END IF;
END $$;
SQL
for file in migrations/*.sql; do
  name=${file##*/}
  cat >> "$batch" <<SQL
SELECT NOT EXISTS (SELECT FROM public.schema_migrations WHERE version = '$name') AS pending \gset
\if :pending
  \i $file
  INSERT INTO public.schema_migrations(version, checksum) SELECT version, checksum FROM manifest WHERE version = '$name';
\endif
SQL
done
cat >> "$batch" <<'SQL'
\set bootstrap_ai `printenv PENDANT_CREATE_AI`
\if :bootstrap_ai
  SELECT EXISTS(SELECT FROM pg_roles WHERE rolname='pendant_ai' AND NOT rolcanlogin) AS enable_ai \gset
  \if :enable_ai
    \set ai_password `printenv AI_DB_PASSWORD`
    ALTER ROLE pendant_ai LOGIN PASSWORD :'ai_password';
  \endif
\endif
\set bootstrap_worker `printenv PENDANT_CREATE_WORKER`
\if :bootstrap_worker
  SELECT EXISTS(SELECT FROM pg_roles WHERE rolname='pendant_worker' AND NOT rolcanlogin) AS enable_login \gset
  \if :enable_login
    \set worker_password `printenv WORKER_DB_PASSWORD`
    ALTER ROLE pendant_worker LOGIN PASSWORD :'worker_password';
  \endif
\endif
SQL
psql -X -w -v ON_ERROR_STOP=1 --single-transaction --file="$batch"
