-- Keep pre-ingestion rows readable. Only protocol v1 rows have capture_session_id.
ALTER TABLE recordings DROP CONSTRAINT recordings_status_check,
  ADD COLUMN capture_session_id uuid,
  ADD COLUMN uploaded_bytes bigint NOT NULL DEFAULT 0,
  ADD COLUMN touched_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN ai_status text NOT NULL DEFAULT 'not_requested'
    CHECK (ai_status IN ('not_requested','queued','running','succeeded','failed','cancelled')),
  ADD COLUMN purged_at timestamptz,
  ADD CHECK (status IN ('uploading','expired','stored','transcribing','ready','failed','deleted')),
  ADD CHECK (uploaded_bytes BETWEEN 0 AND size_bytes),
  ADD CHECK (capture_session_id IS NULL OR
    (storage_key = user_id::text || '/' || id::text || '.wav'
    AND duration_ms BETWEEN 1000 AND 300000
    AND ((codec='pcm_s16le' AND size_bytes=44+duration_ms*32)
      OR (codec='mulaw' AND size_bytes=58+duration_ms*16))
    AND (status IN ('uploading','expired','deleted') OR uploaded_bytes=size_bytes)));
CREATE INDEX recordings_cleanup ON recordings(status,touched_at,id) WHERE purged_at IS NULL;
ALTER TABLE jobs ADD COLUMN lease_token uuid,
  ADD COLUMN manual_retries integer NOT NULL DEFAULT 0 CHECK (manual_retries BETWEEN 0 AND 1),
  ADD CHECK (lease_token IS NULL OR status='running');
CREATE INDEX jobs_monitor ON jobs(status,created_at);
GRANT SELECT, INSERT ON recordings TO pendant_api;
GRANT UPDATE (uploaded_bytes, touched_at, status, revision, deleted_at, ai_status, purged_at) ON recordings TO pendant_api;
GRANT SELECT ON jobs TO pendant_api;
GRANT INSERT (user_id,type,target_id,idempotency_key,next_run_at) ON jobs TO pendant_api;
GRANT UPDATE (status,attempts,next_run_at,lease_token,lease_until,revision,error_code,manual_retries) ON jobs TO pendant_api;

-- Worker gets function execution only. Bind login credentials outside the versioned SQL.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pendant_worker') THEN
    CREATE ROLE pendant_worker NOLOGIN CONNECTION LIMIT 3;
  END IF;
END $$;

-- The queue clock is PostgreSQL's. Never claim an orphaned pre-002 target.
CREATE FUNCTION claim_job(kind text) RETURNS TABLE(
  id uuid, user_id uuid, target_id uuid, lease_token uuid, attempts integer
) LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH choice AS (
    SELECT j.id FROM public.jobs j
    JOIN public.users u ON u.id=j.user_id AND u.deletion_requested_at IS NULL
    JOIN public.user_settings s ON s.user_id=u.id
    WHERE j.type=kind AND j.status='queued' AND j.next_run_at<=now() AND j.attempts<4
    AND ((j.type='transcribe' AND s.recording_acknowledged AND EXISTS (
      SELECT FROM public.recordings r WHERE r.id=j.target_id AND r.user_id=j.user_id
        AND r.status='stored' AND r.deleted_at IS NULL))
      OR (j.type='extract' AND s.external_ai_opt_in AND EXISTS (
        SELECT FROM public.conversations c WHERE c.id=j.target_id AND c.user_id=j.user_id
          AND c.status='ready')))
    ORDER BY j.next_run_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED
  )
  UPDATE public.jobs j SET status='running', attempts=j.attempts+1, lease_token=gen_random_uuid(),
    lease_until=clock_timestamp()+interval '60 seconds', revision=j.revision+1, error_code=NULL
  FROM choice WHERE j.id=choice.id
  RETURNING j.id,j.user_id,j.target_id,j.lease_token,j.attempts
$$;

CREATE FUNCTION heartbeat_job(job_id uuid, token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.jobs SET lease_until=clock_timestamp()+interval '60 seconds',revision=revision+1
   WHERE id=job_id AND status='running' AND lease_token=token AND lease_until>clock_timestamp();
  RETURN FOUND;
END $$;

CREATE FUNCTION finish_job(job_id uuid, token uuid, outcome text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF outcome IS NULL OR outcome NOT IN ('succeeded','retry','failed') THEN
    RAISE EXCEPTION 'Invalid job outcome';
  END IF;
  UPDATE public.jobs SET
    status=CASE WHEN outcome='succeeded' THEN 'succeeded'
      WHEN outcome='retry' AND attempts<4 THEN 'queued' ELSE 'failed' END,
    next_run_at=CASE WHEN outcome='retry' AND attempts<4
      THEN clock_timestamp()+interval '5 seconds' * (1 << (attempts-1)) ELSE next_run_at END,
    error_code=CASE WHEN outcome<>'succeeded' THEN 'handler_error' END,
    lease_token=NULL,lease_until=NULL,revision=revision+1
  WHERE id=job_id AND lease_token=token AND status='running' AND lease_until>clock_timestamp();
  RETURN FOUND;
END $$;

CREATE FUNCTION recover_jobs() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE recovered integer;
BEGIN
  WITH expired AS (
    SELECT id FROM public.jobs WHERE status='running' AND lease_until<=now()
      ORDER BY lease_until LIMIT 50 FOR UPDATE SKIP LOCKED
  )
  UPDATE public.jobs j SET status=CASE WHEN j.attempts>=4 THEN 'failed' ELSE 'queued' END,
    next_run_at=clock_timestamp()+interval '5 seconds' * (1 << least(3,greatest(0,j.attempts-1))),
    error_code='lease_expired',lease_token=NULL,lease_until=NULL,revision=j.revision+1
    FROM expired WHERE j.id=expired.id;
  GET DIAGNOSTICS recovered = ROW_COUNT;
  RETURN recovered;
END $$;
REVOKE ALL ON FUNCTION claim_job(text), heartbeat_job(uuid,uuid), finish_job(uuid,uuid,text), recover_jobs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_job(text), heartbeat_job(uuid,uuid), finish_job(uuid,uuid,text), recover_jobs() TO pendant_worker;

-- Also fence outstanding work when consent is withdrawn during a handler.
CREATE FUNCTION cancel_withdrawn_jobs() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  UPDATE public.jobs SET status='cancelled',lease_until=NULL,lease_token=NULL,revision=revision+1
    WHERE user_id=NEW.user_id AND status IN ('queued','running','failed')
      AND ((type='transcribe' AND NOT NEW.recording_acknowledged)
        OR (type='extract' AND NOT NEW.external_ai_opt_in));
  RETURN NEW;
END $$;
CREATE TRIGGER withdraw_jobs AFTER UPDATE OF recording_acknowledged,external_ai_opt_in ON user_settings
  FOR EACH ROW EXECUTE FUNCTION cancel_withdrawn_jobs();
