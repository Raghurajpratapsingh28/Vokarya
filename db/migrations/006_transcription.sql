-- Existing rows remain readable. The worker writes a complete evidence chain for new rows.
ALTER TABLE transcripts
  ADD COLUMN language_probability double precision CHECK (language_probability BETWEEN 0 AND 1),
  ADD UNIQUE (user_id,recording_id,id);
ALTER TABLE transcript_segments
  ADD COLUMN ordinal integer CHECK (ordinal >= 0),
  ADD COLUMN capture_start_at timestamptz,
  ADD COLUMN capture_end_at timestamptz CHECK (capture_end_at > capture_start_at),
  ADD COLUMN avg_logprob double precision,
  ADD COLUMN no_speech_probability double precision CHECK (no_speech_probability BETWEEN 0 AND 1),
  ADD UNIQUE (transcript_id,ordinal);
ALTER TABLE conversation_recordings
  ADD COLUMN transcript_id uuid,
  ADD UNIQUE (user_id,recording_id,transcript_id),
  ADD FOREIGN KEY (user_id,recording_id,transcript_id)
    REFERENCES transcripts(user_id,recording_id,id) ON DELETE CASCADE;
CREATE UNIQUE INDEX speech_membership ON conversation_recordings(user_id,recording_id)
  WHERE transcript_id IS NOT NULL;
CREATE INDEX recordings_session ON recordings(user_id,device_id,capture_session_id,capture_start_at);

-- Possession of a live claim is required even for reading the file coordinates.
CREATE FUNCTION speech_source(job_id uuid, token uuid)
RETURNS TABLE(storage_key text,size_bytes bigint,checksum text,duration_ms integer,codec text,version integer)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT r.storage_key,r.size_bytes,r.checksum,r.duration_ms,r.codec,
    substring(j.idempotency_key FROM '^transcribe:v([1-9][0-9]{0,8}):')::integer
  FROM public.jobs j JOIN public.recordings r ON (r.user_id,r.id)=(j.user_id,j.recording_id)
    JOIN public.users u ON u.id=r.user_id JOIN public.user_settings s ON s.user_id=u.id
  WHERE j.id=job_id AND j.lease_token=token AND j.status='running' AND j.lease_until>clock_timestamp()
    AND u.deletion_requested_at IS NULL AND s.recording_acknowledged
    AND r.status='stored' AND r.deleted_at IS NULL AND r.purged_at IS NULL
    AND r.capture_session_id IS NOT NULL
    AND j.idempotency_key ~ ('^transcribe:v[1-9][0-9]{0,8}:' || r.id::text || '$')
$$;

-- Use only from the owner-serialized result writer and deletion trigger below.
CREATE FUNCTION invalidate_extraction(owner_id uuid, groups uuid[]) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  UPDATE public.jobs SET status='cancelled',lease_token=NULL,lease_until=NULL,revision=revision+1
    WHERE user_id=owner_id AND conversation_id=ANY(groups) AND status IN ('queued','running','failed');
  UPDATE public.ai_extractions SET status='invalidated'
    WHERE user_id=owner_id AND conversation_id=ANY(groups) AND status<>'invalidated';
  UPDATE public.recordings r SET ai_status='cancelled',revision=revision+1
    FROM public.conversation_recordings m WHERE m.user_id=owner_id AND m.conversation_id=ANY(groups)
      AND (r.user_id,r.id)=(m.user_id,m.recording_id) AND r.ai_status NOT IN ('not_requested','cancelled');
END $$;

CREATE FUNCTION group_speech(clip public.recordings, transcript uuid, opt_in boolean) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  finish timestamptz := clip.capture_start_at + clip.duration_ms * interval '1 millisecond';
  gap CONSTANT interval := interval '5 minutes';
  neighbors uuid[];
  chosen uuid;
  rev integer;
  first_at timestamptz;
  last_at timestamptz;
  has_speech boolean;
BEGIN
  -- Late clips may bridge two previously separate groups. Keep the earliest group ID.
  SELECT array_agg(c.id ORDER BY c.starts_at,c.id) INTO neighbors
  FROM public.conversations c WHERE c.user_id=clip.user_id AND c.status<>'deleted'
    AND c.starts_at<=finish+gap AND c.ends_at>=clip.capture_start_at-gap
    AND EXISTS (SELECT FROM public.conversation_recordings m
      JOIN public.recordings r ON (r.user_id,r.id)=(m.user_id,m.recording_id)
      WHERE m.user_id=clip.user_id AND m.conversation_id=c.id AND m.transcript_id IS NOT NULL
        AND r.device_id=clip.device_id AND r.capture_session_id=clip.capture_session_id AND r.deleted_at IS NULL);
  IF neighbors IS NULL THEN
    INSERT INTO public.conversations(user_id,title,starts_at,ends_at,status)
      VALUES(clip.user_id,'',clip.capture_start_at,finish,'open') RETURNING id INTO chosen;
  ELSE
    chosen := neighbors[1];
    PERFORM public.invalidate_extraction(clip.user_id,neighbors);
    UPDATE public.conversation_recordings SET conversation_id=chosen
      WHERE user_id=clip.user_id AND conversation_id=ANY(neighbors) AND conversation_id<>chosen;
    UPDATE public.conversations SET status='deleted',revision=revision+1
      WHERE user_id=clip.user_id AND id=ANY(neighbors) AND id<>chosen;
  END IF;
  INSERT INTO public.conversation_recordings(user_id,conversation_id,recording_id,transcript_id)
    VALUES(clip.user_id,chosen,clip.id,transcript)
    ON CONFLICT (user_id,recording_id) WHERE transcript_id IS NOT NULL
    DO UPDATE SET transcript_id=EXCLUDED.transcript_id,conversation_id=EXCLUDED.conversation_id;

  SELECT min(r.capture_start_at),max(r.capture_start_at+r.duration_ms*interval '1 millisecond'),
    bool_or(t.status='ready') INTO first_at,last_at,has_speech
  FROM public.conversation_recordings m
    JOIN public.recordings r ON (r.user_id,r.id)=(m.user_id,m.recording_id)
    JOIN public.transcripts t ON (t.user_id,t.id)=(m.user_id,m.transcript_id)
  WHERE m.user_id=clip.user_id AND m.conversation_id=chosen AND r.deleted_at IS NULL;
  UPDATE public.conversations SET starts_at=first_at,ends_at=last_at,
    status=CASE WHEN has_speech THEN 'ready' ELSE 'incomplete' END,
    revision=revision+CASE WHEN neighbors IS NULL THEN 0 ELSE 1 END
    WHERE user_id=clip.user_id AND id=chosen RETURNING revision INTO rev;
  IF has_speech AND opt_in THEN
    INSERT INTO public.jobs(user_id,type,target_id,idempotency_key)
      VALUES(clip.user_id,'extract',chosen,'extract:v1:'||chosen::text||':'||rev::text);
    UPDATE public.recordings r SET ai_status='queued',revision=revision+1
    FROM public.conversation_recordings m JOIN public.transcripts t ON (t.user_id,t.id)=(m.user_id,m.transcript_id)
    WHERE m.user_id=clip.user_id AND m.conversation_id=chosen AND t.status='ready'
      AND (r.user_id,r.id)=(m.user_id,m.recording_id) AND r.deleted_at IS NULL;
  END IF;
END $$;

CREATE FUNCTION publish_speech(job_id uuid,token uuid,expected integer,result jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  clip public.recordings;
  opt_in boolean;
  latest integer;
  tid uuid;
  quality text := result->>'status';
  parts jsonb := result->'segments';
BEGIN
  -- Same owner lock order as account/recording deletion. Recheck after waiting.
  PERFORM 1 FROM public.users u JOIN public.jobs j ON j.user_id=u.id
    WHERE j.id=job_id AND j.lease_token=token AND u.deletion_requested_at IS NULL FOR UPDATE OF u;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT r.* INTO clip FROM public.recordings r JOIN public.jobs j
    ON (r.user_id,r.id)=(j.user_id,j.recording_id)
    WHERE j.id=job_id AND j.lease_token=token FOR UPDATE OF j,r;
  IF NOT FOUND OR NOT EXISTS (SELECT FROM public.speech_source(job_id,token) s WHERE s.version=expected)
    THEN RETURN false; END IF;
  SELECT external_ai_opt_in INTO opt_in FROM public.user_settings WHERE user_id=clip.user_id;
  SELECT coalesce(max(version),0) INTO latest FROM public.transcripts
    WHERE user_id=clip.user_id AND recording_id=clip.id;
  IF latest>=expected THEN RETURN true; END IF; -- Superseded or already published.
  IF expected<>latest+1 OR quality NOT IN ('ready','blank','low_quality','incomplete')
     OR parts IS NULL OR jsonb_typeof(parts)<>'array' OR jsonb_array_length(parts)>2048
     OR (quality='blank')<>(jsonb_array_length(parts)=0) OR pg_column_size(result)>1048576 THEN
    RAISE EXCEPTION 'Invalid transcript result';
  END IF;
  INSERT INTO public.transcripts(user_id,recording_id,version,status,language,language_probability,model_version)
    VALUES(clip.user_id,clip.id,expected,quality,result->>'language',
      (result->>'language_probability')::double precision,result->>'model_version') RETURNING id INTO tid;
  WITH items AS (
    SELECT n, (p->>'start_ms')::integer AS a, (p->>'end_ms')::integer AS b, p
      FROM jsonb_array_elements(parts) WITH ORDINALITY AS el(p,n)
  )
  INSERT INTO public.transcript_segments(user_id,transcript_id,ordinal,start_offset_ms,end_offset_ms,
      capture_start_at,capture_end_at,text,avg_logprob,no_speech_probability)
    SELECT clip.user_id,tid,n-1,a,b,clip.capture_start_at+a*interval '1 millisecond',
      clip.capture_start_at+b*interval '1 millisecond',p->>'text',
      (p->>'avg_logprob')::double precision,(p->>'no_speech_probability')::double precision
    FROM (SELECT *,lag(a) OVER(ORDER BY n) AS prev FROM items) ordered
    WHERE b<=clip.duration_ms AND a>=coalesce(prev,0) AND length(trim(p->>'text')) BETWEEN 1 AND 8192;
  IF (SELECT count(*) FROM public.transcript_segments WHERE transcript_id=tid AND user_id=clip.user_id)
      <>jsonb_array_length(parts) THEN RAISE EXCEPTION 'Invalid segment'; END IF;
  PERFORM public.group_speech(clip,tid,opt_in);
  RETURN true;
END $$;

CREATE FUNCTION fail_speech(job_id uuid,token uuid,reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF reason NOT IN ('too_short','unsupported_audio','corrupt_audio','invalid_storage_key','unsupported_source')
    THEN RAISE EXCEPTION 'Invalid speech failure'; END IF;
  UPDATE public.jobs SET status='failed',error_code=reason,lease_token=NULL,lease_until=NULL,revision=revision+1
    WHERE type='transcribe' AND id=job_id AND lease_token=token AND status='running' AND lease_until>clock_timestamp();
  RETURN FOUND;
END $$;

CREATE FUNCTION detach_speech() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE group_id uuid;
BEGIN
  UPDATE public.jobs SET status='cancelled',lease_token=NULL,lease_until=NULL,revision=revision+1
    WHERE user_id=NEW.user_id AND recording_id=NEW.id AND status IN ('queued','running','failed');
  SELECT conversation_id INTO group_id FROM public.conversation_recordings
    WHERE user_id=NEW.user_id AND recording_id=NEW.id AND transcript_id IS NOT NULL;
  IF FOUND THEN
    PERFORM public.invalidate_extraction(NEW.user_id,ARRAY[group_id]);
    DELETE FROM public.conversation_recordings WHERE user_id=NEW.user_id AND recording_id=NEW.id
      AND conversation_id=group_id;
    UPDATE public.conversations SET revision=revision+1,
      status=CASE WHEN bounds.a IS NULL THEN 'deleted' ELSE 'incomplete' END,
      starts_at=coalesce(bounds.a,starts_at), ends_at=coalesce(bounds.b,ends_at)
    FROM (SELECT min(r.capture_start_at) a,max(r.capture_start_at+r.duration_ms*interval '1 millisecond') b
       FROM public.conversation_recordings m JOIN public.recordings r ON (m.user_id,m.recording_id)=(r.user_id,r.id)
       WHERE m.user_id=NEW.user_id AND m.conversation_id=group_id AND r.deleted_at IS NULL) bounds
    WHERE user_id=NEW.user_id AND id=group_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER detach_deleted_speech AFTER UPDATE OF deleted_at ON recordings
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION detach_speech();

CREATE FUNCTION withdraw_extraction() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  UPDATE public.recordings SET ai_status='cancelled',revision=revision+1
    WHERE user_id=NEW.user_id AND ai_status IN ('queued','running','failed');
  RETURN NEW;
END $$;
CREATE TRIGGER withdraw_extraction AFTER UPDATE OF external_ai_opt_in ON user_settings
  FOR EACH ROW WHEN (OLD.external_ai_opt_in AND NOT NEW.external_ai_opt_in) EXECUTE FUNCTION withdraw_extraction();

REVOKE ALL ON FUNCTION speech_source(uuid,uuid),publish_speech(uuid,uuid,integer,jsonb),
  fail_speech(uuid,uuid,text),invalidate_extraction(uuid,uuid[]),group_speech(public.recordings,uuid,boolean),
  detach_speech(),withdraw_extraction() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION speech_source(uuid,uuid),publish_speech(uuid,uuid,integer,jsonb),
  fail_speech(uuid,uuid,text) TO pendant_worker;
