-- Fail closed on legacy conflicting schedules. Never pick one on behalf of a user.
CREATE UNIQUE INDEX reminders_one_active ON reminders(user_id,task_id) WHERE status='scheduled';

-- A changed end date is also a changed deadline. Preserve the Phase 6 edit fence.
CREATE OR REPLACE FUNCTION task_transition() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 NEW.version:=OLD.version+1;
 IF NEW.status<>'confirmed' OR NEW.removed_at IS NOT NULL OR
    NEW.invalidated_at IS DISTINCT FROM OLD.invalidated_at OR
    (NEW.due_at,NEW.due_local_date,NEW.due_through,NEW.timezone) IS DISTINCT FROM
    (OLD.due_at,OLD.due_local_date,OLD.due_through,OLD.timezone) THEN
   UPDATE public.reminders SET status='cancelled',revision=revision+1
   WHERE user_id=NEW.user_id AND task_id=NEW.id AND status IN ('scheduled','failed');
 END IF;
 RETURN NEW;
END $$;

-- The model role must never promote a task or overwrite an owner's decision,
-- including on upsert. Run as the caller before the normal version trigger.
REVOKE INSERT,UPDATE ON tasks FROM pendant_ai;
GRANT INSERT(user_id,status,title,owner,due_at,due_local_date,due_through,timezone,
 timing_uncertainty,original_timing,priority,source_segment_id,extraction_id,evidence_key,suggestion_kind,evidence)
 ON tasks TO pendant_ai;
GRANT UPDATE(status,title,due_at,due_local_date,due_through,timezone,timing_uncertainty,
 original_timing,priority,source_segment_id,extraction_id,suggestion_kind,evidence,updated_at)
 ON tasks TO pendant_ai;

CREATE FUNCTION protect_review() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF current_user='pendant_ai' AND (
   NEW.status NOT IN ('suggested','cancelled') OR NEW.suggestion_kind IS NULL
   OR NEW.source_segment_id IS NULL OR NEW.evidence_key IS NULL
   OR (TG_OP='UPDATE' AND (OLD.status NOT IN ('suggested','cancelled')
     OR OLD.suggestion_kind IS NULL OR OLD.edited_at IS NOT NULL
     OR OLD.revision<>1 OR OLD.removed_at IS NOT NULL))) THEN
   RAISE insufficient_privilege USING MESSAGE='Review requires an authenticated action';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION protect_review() FROM PUBLIC;
CREATE TRIGGER protect_review BEFORE INSERT OR UPDATE ON tasks
 FOR EACH ROW EXECUTE FUNCTION protect_review();
