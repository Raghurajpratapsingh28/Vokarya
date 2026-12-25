-- The text process has its own login. It never receives a path, audio, login or mail data.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pendant_ai') THEN
    CREATE ROLE pendant_ai NOLOGIN CONNECTION LIMIT 3;
  END IF;
END $$;
ALTER ROLE pendant_ai SET timezone TO 'UTC';
ALTER ROLE pendant_ai SET idle_in_transaction_session_timeout TO '10s';
ALTER TABLE jobs ADD UNIQUE(user_id,id);
CREATE TABLE ai_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  UNIQUE(user_id,id), job_id uuid NOT NULL, model text NOT NULL, prompt_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), rates jsonb NOT NULL,
  reserved_micros bigint NOT NULL CHECK(reserved_micros>0),
  charged_micros bigint CHECK(charged_micros>=0), usage jsonb,
  state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','rejected','measured','unknown')),
  FOREIGN KEY(user_id,job_id) REFERENCES jobs(user_id,id)
);
CREATE INDEX ai_month ON ai_usage(user_id,created_at);
CREATE TABLE ai_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, transcript_id uuid NOT NULL,
  first_ordinal integer NOT NULL CHECK(first_ordinal>=0), last_ordinal integer NOT NULL CHECK(last_ordinal>=first_ordinal),
  facts jsonb NOT NULL CHECK(jsonb_typeof(facts)='array'), usage_id uuid NOT NULL,
  FOREIGN KEY(user_id,usage_id) REFERENCES ai_usage(user_id,id), UNIQUE(user_id,usage_id),
  UNIQUE(transcript_id,first_ordinal),
  FOREIGN KEY (user_id,transcript_id) REFERENCES transcripts(user_id,id) ON DELETE CASCADE
);
CREATE TABLE journal_dirty (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE, local_date date NOT NULL,
  run_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(user_id,local_date)
);
CREATE INDEX journal_due ON journal_dirty(run_at);
CREATE TABLE hourly_notes (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE, local_date date NOT NULL,
  hour integer NOT NULL CHECK(hour BETWEEN 0 AND 23), timezone text NOT NULL,
  version integer NOT NULL DEFAULT 1, content jsonb NOT NULL,
  PRIMARY KEY(user_id,local_date,hour,timezone)
);
ALTER TABLE tasks ADD COLUMN due_through date, ADD COLUMN suggestion_kind text,
  ADD COLUMN evidence jsonb, ADD COLUMN edited_at timestamptz;
ALTER TABLE important_points ADD COLUMN evidence_key text, ADD UNIQUE(user_id,evidence_key);
ALTER TABLE daily_journals ADD COLUMN generated jsonb NOT NULL DEFAULT '{}';

-- Invalidate the cached day synchronously. The text process also rolls it up with outbound AI off.
CREATE FUNCTION dirty_capture(owner_id uuid, rid uuid) RETURNS void LANGUAGE sql SET search_path=pg_catalog AS $$
  INSERT INTO public.journal_dirty(user_id,local_date)
    SELECT DISTINCT r.user_id,d FROM public.recordings r
      CROSS JOIN LATERAL (VALUES(r.local_date),
         (((r.capture_start_at+r.duration_ms*interval '1 millisecond') AT TIME ZONE r.capture_timezone)::date)) AS dates(d)
    WHERE r.user_id=owner_id AND r.id=rid AND r.capture_session_id IS NOT NULL
    ON CONFLICT(user_id,local_date) DO UPDATE SET run_at=clock_timestamp()
$$;
CREATE FUNCTION note_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME='recordings' THEN
    PERFORM public.dirty_capture(NEW.user_id,NEW.id);
  ELSIF TG_TABLE_NAME='ai_parts' THEN
    PERFORM public.dirty_capture(NEW.user_id,t.recording_id) FROM public.transcripts t
      WHERE t.user_id=NEW.user_id AND t.id=NEW.transcript_id;
  ELSE
    PERFORM public.dirty_capture(OLD.user_id,OLD.recording_id);
    IF TG_OP='DELETE' OR OLD.transcript_id IS DISTINCT FROM NEW.transcript_id THEN
      DELETE FROM public.ai_parts WHERE user_id=OLD.user_id AND transcript_id=OLD.transcript_id;
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER journal_recording AFTER INSERT OR UPDATE OF status,ai_status,deleted_at ON recordings
  FOR EACH ROW EXECUTE FUNCTION note_change();
CREATE TRIGGER journal_part AFTER INSERT ON ai_parts FOR EACH ROW EXECUTE FUNCTION note_change();
CREATE TRIGGER journal_member AFTER DELETE OR UPDATE ON conversation_recordings FOR EACH ROW EXECUTE FUNCTION note_change();
INSERT INTO journal_dirty(user_id,local_date)
  SELECT DISTINCT user_id,local_date FROM recordings WHERE capture_session_id IS NOT NULL AND deleted_at IS NULL;

-- Pin the new version to the same recording. Old segments remain immutable evidence.
CREATE FUNCTION correct_segment(owner_id uuid, segment uuid, expected integer, replacement text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE old_id uuid; new_id uuid; clip public.recordings; consent boolean;
BEGIN
  PERFORM 1 FROM public.users WHERE id=owner_id AND deletion_requested_at IS NULL FOR UPDATE;
  IF NOT FOUND OR replacement IS NULL OR length(trim(replacement)) NOT BETWEEN 1 AND 8192 THEN RETURN NULL; END IF;
  SELECT m.transcript_id INTO old_id FROM public.conversation_recordings m
    JOIN public.transcripts t ON (t.user_id,t.id)=(m.user_id,m.transcript_id)
    JOIN public.transcript_segments s ON (s.user_id,s.transcript_id)=(t.user_id,t.id)
    JOIN public.conversations c ON (c.user_id,c.id)=(m.user_id,m.conversation_id)
    WHERE m.user_id=owner_id AND s.id=segment AND t.version=expected AND c.status<>'deleted';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT r.* INTO clip FROM public.recordings r JOIN public.transcripts t
    ON (r.user_id,r.id)=(t.user_id,t.recording_id)
    WHERE r.user_id=owner_id AND t.id=old_id AND r.status='stored' AND r.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.transcripts(user_id,recording_id,version,model_version,status,language)
    SELECT owner_id,clip.id,expected+1,'user-correction',status,language FROM public.transcripts
    WHERE user_id=owner_id AND id=old_id RETURNING id INTO new_id;
  INSERT INTO public.transcript_segments(user_id,transcript_id,ordinal,start_offset_ms,end_offset_ms,
      capture_start_at,capture_end_at,text,speaker_label,revision)
    SELECT owner_id,new_id,ordinal,start_offset_ms,end_offset_ms,capture_start_at,capture_end_at,
      CASE WHEN id=segment THEN replacement ELSE text END,speaker_label,revision+(id=segment)::int
    FROM public.transcript_segments WHERE user_id=owner_id AND transcript_id=old_id;
  SELECT external_ai_opt_in INTO consent FROM public.user_settings WHERE user_id=owner_id;
  PERFORM public.group_speech(clip,new_id,consent);
  RETURN new_id;
END $$;

CREATE FUNCTION ai_lock(owner_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM 1 FROM public.users WHERE id=owner_id FOR UPDATE;
  RETURN FOUND;
END $$;
CREATE FUNCTION ai_claim() RETURNS TABLE(id uuid,user_id uuid,target_id uuid,lease_token uuid,attempts integer)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT * FROM public.claim_job('extract') $$;
CREATE FUNCTION ai_guard(jid uuid,token uuid) RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT c.revision FROM public.jobs j JOIN public.conversations c ON (c.user_id,c.id)=(j.user_id,j.conversation_id)
    JOIN public.users u ON u.id=j.user_id JOIN public.user_settings s ON s.user_id=u.id
    WHERE j.id=jid AND j.status='running' AND j.lease_token=token AND j.lease_until>clock_timestamp()
      AND c.status='ready' AND u.deletion_requested_at IS NULL AND s.external_ai_opt_in
      AND j.idempotency_key='extract:v1:'||c.id::text||':'||c.revision::text
$$;

-- One contiguous slice of one pinned, ready transcript. History is never input context.
CREATE FUNCTION ai_input(jid uuid,token uuid) RETURNS SETOF jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH next_source AS (
    SELECT t.id,t.user_id,t.version,r.capture_timezone,r.device_id,r.capture_session_id,
      coalesce((SELECT max(last_ordinal)+1 FROM public.ai_parts p WHERE p.user_id=t.user_id AND p.transcript_id=t.id),0) AS first
    FROM public.jobs j JOIN public.conversation_recordings m ON (m.user_id,m.conversation_id)=(j.user_id,j.conversation_id)
    JOIN public.recordings r ON (r.user_id,r.id)=(m.user_id,m.recording_id)
    JOIN public.transcripts t ON (t.user_id,t.id)=(m.user_id,m.transcript_id)
    WHERE j.id=jid AND public.ai_guard(jid,token) IS NOT NULL AND t.status='ready'
      AND r.deleted_at IS NULL AND r.status='stored'
      AND EXISTS(SELECT FROM public.transcript_segments x WHERE x.user_id=t.user_id AND x.transcript_id=t.id
        AND x.ordinal>coalesce((SELECT max(last_ordinal) FROM public.ai_parts p WHERE p.user_id=t.user_id AND p.transcript_id=t.id),-1))
    ORDER BY r.capture_start_at,r.id LIMIT 1
  )
  SELECT jsonb_build_object('transcript',n.id,'version',n.version,'ordinal',s.ordinal,'id',s.id,'revision',s.revision,
      'capture',s.capture_start_at,'zone',coalesce(nullif(n.capture_timezone,''),'Asia/Kolkata'),
      'device',n.device_id,'session',n.capture_session_id,'text',s.text)
    FROM next_source n JOIN public.transcript_segments s ON (s.user_id,s.transcript_id)=(n.user_id,n.id)
    WHERE s.ordinal>=n.first ORDER BY s.ordinal LIMIT 32
$$;

CREATE FUNCTION ai_delay(jid uuid,token uuid,seconds integer,reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF reason NOT IN ('budget','provider','invalid_output','unsupported_evidence','configuration','stale') THEN
    RAISE EXCEPTION 'Unknown outcome'; END IF;
  UPDATE public.jobs SET status=CASE WHEN reason='stale' THEN 'cancelled'
    WHEN reason='budget' THEN 'queued' WHEN attempts>=4 OR reason='configuration' THEN 'failed' ELSE 'queued' END,
    attempts=attempts-CASE WHEN reason='budget' THEN 1 ELSE 0 END,
    next_run_at=clock_timestamp()+interval '1 second'*greatest(5*(1<<(attempts-1)),least(seconds,86400)),
    lease_token=NULL,lease_until=NULL,error_code=reason,revision=revision+1
    WHERE id=jid AND type='extract' AND lease_token=token AND status='running' AND lease_until>clock_timestamp();
END $$;
CREATE FUNCTION ai_state() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  UPDATE public.recordings r SET ai_status=NEW.status,revision=r.revision+1
    FROM public.conversation_recordings m JOIN public.transcripts t ON (t.user_id,t.id)=(m.user_id,m.transcript_id)
    JOIN public.conversations c ON (c.user_id,c.id)=(m.user_id,m.conversation_id)
    WHERE m.user_id=NEW.user_id AND m.conversation_id=NEW.conversation_id AND t.status='ready'
    AND NEW.idempotency_key='extract:v1:'||c.id::text||':'||c.revision::text
    AND (r.user_id,r.id)=(m.user_id,m.recording_id) AND r.deleted_at IS NULL AND r.ai_status<>NEW.status;
  RETURN NULL;
END $$;
CREATE TRIGGER reflect_ai AFTER UPDATE OF status ON jobs FOR EACH ROW
  WHEN (NEW.type='extract' AND NEW.status<>OLD.status) EXECUTE FUNCTION ai_state();

CREATE VIEW current_parts AS
 SELECT p.id,p.user_id,p.transcript_id,p.facts,p.usage_id,m.conversation_id,c.revision,r.capture_start_at,p.first_ordinal
 FROM ai_parts p JOIN conversation_recordings m ON (m.user_id,m.transcript_id)=(p.user_id,p.transcript_id)
 JOIN conversations c ON (c.user_id,c.id)=(m.user_id,m.conversation_id)
 JOIN recordings r ON (r.user_id,r.id)=(m.user_id,m.recording_id)
 WHERE c.status<>'deleted' AND r.deleted_at IS NULL;

CREATE VIEW ai_days AS
 SELECT r.user_id,r.local_date,r.capture_timezone,r.id,r.ai_status,r.status,t.status AS quality
 FROM recordings r LEFT JOIN conversation_recordings m ON (m.user_id,m.recording_id)=(r.user_id,r.id)
 LEFT JOIN transcripts t ON (t.user_id,t.id)=(m.user_id,m.transcript_id)
 WHERE r.deleted_at IS NULL AND r.capture_session_id IS NOT NULL AND r.status IN ('uploading','stored');

REVOKE ALL ON FUNCTION dirty_capture(uuid,uuid),note_change(),correct_segment(uuid,uuid,integer,text),
  ai_lock(uuid),ai_claim(),ai_guard(uuid,uuid),ai_input(uuid,uuid),ai_delay(uuid,uuid,integer,text),ai_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION correct_segment(uuid,uuid,integer,text) TO pendant_api;
GRANT SELECT ON transcripts,transcript_segments,conversation_recordings,conversations,ai_extractions,daily_journals,
  journal_dirty,ai_usage,tasks,important_points,current_parts TO pendant_api;
GRANT EXECUTE ON FUNCTION ai_lock(uuid),ai_claim(),ai_guard(uuid,uuid),ai_input(uuid,uuid),
  ai_delay(uuid,uuid,integer,text),heartbeat_job(uuid,uuid),finish_job(uuid,uuid,text),recover_jobs() TO pendant_ai;
GRANT SELECT ON current_parts,ai_days TO pendant_ai;
GRANT SELECT,INSERT ON ai_parts TO pendant_ai;
GRANT SELECT,INSERT,UPDATE ON ai_usage,ai_extractions,daily_journals,hourly_notes,tasks,important_points TO pendant_ai;
GRANT SELECT,INSERT,UPDATE,DELETE ON journal_dirty TO pendant_ai;
GRANT DELETE ON hourly_notes,important_points TO pendant_ai;
-- Logical deletion of an entire group must also retire visible derived data.
CREATE FUNCTION retire_notes() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM public.invalidate_extraction(NEW.user_id,ARRAY[NEW.id]);
  DELETE FROM public.conversation_recordings WHERE user_id=NEW.user_id AND conversation_id=NEW.id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION retire_notes() FROM PUBLIC;
CREATE TRIGGER retire_notes AFTER UPDATE OF status ON conversations
  FOR EACH ROW WHEN (NEW.status='deleted' AND OLD.status<>'deleted') EXECUTE FUNCTION retire_notes();
