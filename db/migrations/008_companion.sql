-- Companion reads, explicit review, delivery and bounded lifecycle sweeps.
ALTER TABLE conversations ADD COLUMN title_version integer NOT NULL DEFAULT 1;
ALTER TABLE tasks ADD COLUMN version integer NOT NULL DEFAULT 1,
  ADD COLUMN completed_at timestamptz, ADD COLUMN removed_at timestamptz,
  ADD COLUMN invalidated_at timestamptz;
ALTER TABLE important_points ADD COLUMN removed_at timestamptz;
ALTER TABLE reminders ADD COLUMN timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  ADD COLUMN attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN retry_at timestamptz, ADD COLUMN sent_at timestamptz, ADD COLUMN read_at timestamptz;
CREATE INDEX reminders_owner ON reminders(user_id,task_id,status);
ALTER TABLE recordings ADD COLUMN audio_expired_at timestamptz, ADD COLUMN transcript_expired_at timestamptz;
ALTER TABLE export_requests ADD COLUMN grant_hash text, ADD COLUMN session_id uuid,
  ADD COLUMN local_date date, ADD COLUMN format text CHECK(format IN ('markdown','json'));
CREATE TABLE removal_log(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('recording','conversation')), target_id uuid NOT NULL,
 recording_ids uuid[] NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
 UNIQUE(user_id,kind,target_id)
);
CREATE INDEX removals_pending ON removal_log(created_at) WHERE completed_at IS NULL;
CREATE INDEX search_segments ON transcript_segments USING gin(to_tsvector('simple',text));
CREATE INDEX search_titles ON conversations USING gin(to_tsvector('simple',title));
CREATE INDEX search_ai_titles ON ai_extractions USING gin(to_tsvector('simple',coalesce(structured_result#>>'{title,text}','')));
CREATE INDEX search_points ON important_points USING gin(to_tsvector('simple',text));
CREATE INDEX search_tasks ON tasks USING gin(to_tsvector('simple',title||' '||coalesce(description,'')));
CREATE INDEX search_journals ON daily_journals USING gin(to_tsvector('simple',coalesce(content->>'text','')||' '||coalesce(generated->>'summary','')));
CREATE INDEX tasks_owner_status ON tasks(user_id,status,id);
CREATE INDEX segments_owner ON transcript_segments(user_id,id,transcript_id);
CREATE INDEX expiry_sources ON transcripts(user_id,recording_id,created_at);
GRANT SELECT,INSERT,UPDATE ON tasks,reminders,removal_log TO pendant_api;
GRANT UPDATE(text,bookmarked,revision,removed_at) ON important_points TO pendant_api;
GRANT UPDATE(content,edited_at,version) ON daily_journals TO pendant_api;
GRANT UPDATE(title,title_version) ON conversations TO pendant_api;
GRANT UPDATE(audio_expired_at,transcript_expired_at) ON recordings TO pendant_api;

-- AI uses revision=1 as its write boundary. A separate counter fences user reads
-- against every change, including a candidate being replaced during review.
CREATE FUNCTION task_transition() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 NEW.version:=OLD.version+1;
 IF NEW.status<>'confirmed' OR NEW.removed_at IS NOT NULL OR
    NEW.invalidated_at IS DISTINCT FROM OLD.invalidated_at OR
    (NEW.due_at,NEW.due_local_date,NEW.timezone) IS DISTINCT FROM (OLD.due_at,OLD.due_local_date,OLD.timezone) THEN
   UPDATE public.reminders SET status='cancelled',revision=revision+1
   WHERE user_id=NEW.user_id AND task_id=NEW.id AND status IN ('scheduled','failed');
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER task_transition BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION task_transition();

CREATE FUNCTION reminder_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.status IN ('scheduled','sent') AND EXISTS(SELECT FROM public.tasks WHERE user_id=NEW.user_id AND id=NEW.task_id) AND NOT EXISTS (
    SELECT FROM public.tasks t JOIN public.user_settings s USING(user_id)
    JOIN public.users u ON u.id=t.user_id WHERE t.user_id=NEW.user_id AND t.id=NEW.task_id
      AND u.deletion_requested_at IS NULL AND s.notifications AND t.status='confirmed'
      AND t.removed_at IS NULL AND t.invalidated_at IS NULL)
 THEN RAISE check_violation USING MESSAGE='Ineligible schedule'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reminder_guard BEFORE INSERT OR UPDATE OF status ON reminders
 FOR EACH ROW EXECUTE FUNCTION reminder_guard();

CREATE FUNCTION cancel_notifications() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE public.reminders SET status='cancelled',revision=revision+1
 WHERE user_id=NEW.user_id AND status IN ('scheduled','failed');
 RETURN NULL;
END $$;
CREATE TRIGGER stop_notifications AFTER UPDATE OF notifications ON user_settings
 FOR EACH ROW WHEN (NOT NEW.notifications) EXECUTE FUNCTION cancel_notifications();

-- Source replacement (including correction) retires old machine suggestions.
-- Explicitly retained tasks become independent and require evidence acknowledgement.
CREATE FUNCTION unlink_source() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.transcript_id IS NULL OR (TG_OP='UPDATE' AND OLD.transcript_id IS NOT DISTINCT FROM NEW.transcript_id)
   THEN RETURN NULL; END IF;
 DELETE FROM public.tasks t USING public.transcript_segments s
 WHERE t.user_id=OLD.user_id AND s.user_id=t.user_id AND s.transcript_id=OLD.transcript_id
   AND t.source_segment_id=s.id AND t.suggestion_kind IS NOT NULL AND t.edited_at IS NULL
   AND t.revision=1 AND t.status IN ('suggested','cancelled');
 UPDATE public.tasks t SET source_segment_id=NULL,extraction_id=NULL,evidence=NULL,invalidated_at=now(),
   revision=t.revision+1,updated_at=now()
 FROM public.transcript_segments s WHERE t.user_id=OLD.user_id AND s.user_id=t.user_id
   AND s.transcript_id=OLD.transcript_id AND t.source_segment_id=s.id;
 RETURN NULL;
END $$;
CREATE TRIGGER unlink_source AFTER DELETE OR UPDATE OF transcript_id ON conversation_recordings
 FOR EACH ROW EXECUTE FUNCTION unlink_source();

-- Preserve aggregate usage but remove payloads when evidence is invalidated.
CREATE FUNCTION redact_result() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 NEW.structured_result:=NULL;
 RETURN NEW;
END $$;
CREATE TRIGGER redact_result BEFORE UPDATE OF status ON ai_extractions FOR EACH ROW
 WHEN (NEW.status='invalidated') EXECUTE FUNCTION redact_result();

CREATE FUNCTION erase_text() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 DELETE FROM public.transcripts WHERE user_id=NEW.user_id AND recording_id=NEW.id;
 DELETE FROM public.hourly_notes h USING public.journal_dirty d
   WHERE h.user_id=NEW.user_id AND h.user_id=d.user_id AND h.local_date=d.local_date AND d.run_at<=clock_timestamp();
 UPDATE public.daily_journals j SET generated='{}',processing_state='incomplete',version=version+1,
    content=CASE WHEN j.edited_at IS NULL THEN '{}' ELSE j.content END
 FROM public.journal_dirty d WHERE j.user_id=NEW.user_id AND d.user_id=j.user_id AND d.local_date=j.local_date
   AND d.run_at<=clock_timestamp();
 IF NEW.deleted_at IS NOT NULL THEN
   INSERT INTO public.removal_log(user_id,kind,target_id,recording_ids) VALUES(NEW.user_id,'recording',NEW.id,ARRAY[NEW.id])
   ON CONFLICT DO NOTHING;
 END IF;
 RETURN NULL;
END $$;
-- Fire after detach_deleted_speech on deletion, and use the same fence on expiry.
CREATE TRIGGER detach_expired_speech AFTER UPDATE OF transcript_expired_at ON recordings
 FOR EACH ROW WHEN (OLD.transcript_expired_at IS NULL AND NEW.transcript_expired_at IS NOT NULL AND NEW.deleted_at IS NULL)
 EXECUTE FUNCTION detach_speech();
CREATE TRIGGER z_erase_text AFTER UPDATE OF deleted_at,transcript_expired_at ON recordings
 FOR EACH ROW WHEN ((OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) OR
  (OLD.transcript_expired_at IS NULL AND NEW.transcript_expired_at IS NOT NULL)) EXECUTE FUNCTION erase_text();
CREATE FUNCTION redact_title() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN NEW.title:=''; RETURN NEW; END $$;
CREATE TRIGGER redact_title BEFORE UPDATE OF status ON conversations
 FOR EACH ROW WHEN (NEW.status='deleted') EXECUTE FUNCTION redact_title();

-- Explicit user reprocessing discards the cached parts of this group only.
CREATE FUNCTION reprocess_notes(owner_id uuid,cid uuid,expected integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE rev integer;
BEGIN
 PERFORM FROM public.users WHERE id=owner_id AND deletion_requested_at IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM public.user_settings WHERE user_id=owner_id AND external_ai_opt_in)
   THEN RETURN NULL; END IF;
 SELECT revision INTO rev FROM public.conversations WHERE user_id=owner_id AND id=cid AND status<>'deleted' FOR UPDATE;
 IF rev<>expected OR rev IS NULL OR NOT EXISTS(
   SELECT FROM public.conversation_recordings m JOIN public.transcripts t ON (t.user_id,t.id)=(m.user_id,m.transcript_id)
   WHERE m.user_id=owner_id AND m.conversation_id=cid AND t.status='ready') THEN RETURN NULL; END IF;
 PERFORM public.invalidate_extraction(owner_id,ARRAY[cid]);
 DELETE FROM public.ai_parts p USING public.conversation_recordings m WHERE p.user_id=owner_id
  AND m.user_id=p.user_id AND p.transcript_id=m.transcript_id AND m.conversation_id=cid;
 UPDATE public.conversations SET status='ready',revision=revision+1 WHERE user_id=owner_id AND id=cid RETURNING revision INTO rev;
 INSERT INTO public.jobs(user_id,type,target_id,idempotency_key) VALUES(owner_id,'extract',cid,'extract:v1:'||cid::text||':'||rev::text);
 UPDATE public.recordings r SET ai_status='queued',revision=r.revision+1
 FROM public.conversation_recordings m JOIN public.transcripts t ON (t.user_id,t.id)=(m.user_id,m.transcript_id)
 WHERE m.user_id=owner_id AND m.conversation_id=cid AND t.status='ready' AND (r.user_id,r.id)=(m.user_id,m.recording_id);
 RETURN rev;
END $$;

-- Only finalize a previously requested deletion after every audio unlink is durable.
CREATE FUNCTION complete_erasure(owner_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM FROM public.users WHERE id=owner_id AND deletion_requested_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT FROM public.recordings WHERE user_id=owner_id AND purged_at IS NULL) THEN RETURN false; END IF;
 UPDATE public.deletion_requests SET status='complete',completed_at=clock_timestamp(),revision=revision+1
   WHERE user_id=owner_id AND status IN ('pending','running');
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM public.users WHERE id=owner_id;
 RETURN true;
END $$;

REVOKE ALL ON FUNCTION task_transition(),reminder_guard(),cancel_notifications(),unlink_source(),redact_result(),
 erase_text(),redact_title(),reprocess_notes(uuid,uuid,integer),complete_erasure(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION reprocess_notes(uuid,uuid,integer),complete_erasure(uuid) TO pendant_api;

-- A current-only read model. Owner and date predicates are supplied by the API.
-- No paths, authentication state, digests, usage payloads or retired versions.
CREATE VIEW companion_index AS
 SELECT c.user_id,'conversation'::text kind,c.id,
 (SELECT min(r.local_date) FROM conversation_recordings m JOIN recordings r ON (r.user_id,r.id)=(m.user_id,m.recording_id)
   WHERE m.user_id=c.user_id AND m.conversation_id=c.id AND r.deleted_at IS NULL) AS day,
 coalesce(nullif(c.title,''),a.structured_result#>>'{title,text}','') body,
 c.id conversation_id,NULL::uuid recording_id,
 jsonb_build_object('startsAt',c.starts_at,'endsAt',c.ends_at,'version',c.revision) extra
 FROM conversations c LEFT JOIN LATERAL (SELECT structured_result FROM ai_extractions
  WHERE user_id=c.user_id AND conversation_id=c.id AND status='ready' AND input_version=c.revision ORDER BY created_at DESC LIMIT 1) a ON true
 WHERE c.status<>'deleted'
 UNION ALL
 SELECT s.user_id,'segment',s.id,(s.capture_start_at AT TIME ZONE r.capture_timezone)::date,s.text,m.conversation_id,r.id,
 jsonb_build_object('transcriptId',s.transcript_id,'startMs',s.start_offset_ms,'endMs',s.end_offset_ms,'capture',s.capture_start_at,'revision',s.revision)
 FROM transcript_segments s JOIN conversation_recordings m ON (m.user_id,m.transcript_id)=(s.user_id,s.transcript_id)
 JOIN recordings r ON (r.user_id,r.id)=(m.user_id,m.recording_id)
 JOIN conversations c ON (c.user_id,c.id)=(m.user_id,m.conversation_id)
 WHERE r.deleted_at IS NULL AND c.status<>'deleted'
 UNION ALL
 SELECT p.user_id,'point',p.id,p.local_date,p.text,m.conversation_id,m.recording_id,
 jsonb_build_object('bookmarked',p.bookmarked,'segmentId',s.id)
 FROM important_points p JOIN transcript_segments s ON (s.user_id,s.id)=(p.user_id,p.source_segment_id)
 JOIN conversation_recordings m ON (m.user_id,m.transcript_id)=(s.user_id,s.transcript_id)
 WHERE p.removed_at IS NULL
 UNION ALL
 SELECT t.user_id,'task',t.id,t.due_local_date,t.title||' '||coalesce(t.description,''),m.conversation_id,m.recording_id,
 jsonb_build_object('title',t.title,'owner',t.owner,'description',t.description,'status',t.status,'priority',t.priority,
  'dueAt',t.due_at,'through',t.due_through,'timezone',t.timezone,'completedAt',t.completed_at,'segmentId',t.source_segment_id,
  'originalTiming',t.original_timing,'invalidated',t.invalidated_at IS NOT NULL,'captureDay',t.evidence->>'day')
 FROM tasks t LEFT JOIN transcript_segments s ON (s.user_id,s.id)=(t.user_id,t.source_segment_id)
 LEFT JOIN conversation_recordings m ON (m.user_id,m.transcript_id)=(s.user_id,s.transcript_id)
 WHERE t.removed_at IS NULL AND (t.suggestion_kind IS NULL OR m.transcript_id IS NOT NULL
  OR t.revision>1 OR t.edited_at IS NOT NULL OR t.status IN ('confirmed','completed','dismissed'))
 UNION ALL
 SELECT j.user_id,'journal',j.id,j.local_date,coalesce(j.content->>'text','')||' '||coalesce(j.generated->>'summary',''),NULL,NULL,
 jsonb_build_object('edited',j.edited_at IS NOT NULL,'state',j.processing_state,'timezone',j.timezone,'version',j.version,'hours',j.generated->'hours')
 FROM daily_journals j WHERE NOT EXISTS (SELECT FROM journal_dirty d WHERE d.user_id=j.user_id AND d.local_date=j.local_date AND d.run_at<=now());
GRANT SELECT ON companion_index TO pendant_api;

