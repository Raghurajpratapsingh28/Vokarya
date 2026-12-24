-- Invalidate all pre-transfer proofs without querying any prior owner's rows.
ALTER TABLE hardware_keys ADD COLUMN binding_epoch integer NOT NULL DEFAULT 0;
ALTER TABLE pairing_challenges ADD COLUMN binding_epoch integer NOT NULL DEFAULT 0;

CREATE FUNCTION advance_binding_epoch() RETURNS trigger LANGUAGE plpgsql
  SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.hardware_keys SET binding_epoch=binding_epoch+1 WHERE hardware_id=OLD.hardware_id;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION advance_binding_epoch() FROM PUBLIC;
CREATE TRIGGER released_binding AFTER UPDATE OF state ON devices
  FOR EACH ROW WHEN (OLD.state <> 'unpaired' AND NEW.state='unpaired')
  EXECUTE FUNCTION advance_binding_epoch();

-- Serialize session creation against deletion. A pending account cannot reconnect.
CREATE FUNCTION require_active_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM public.users WHERE id=NEW.user_id AND deletion_requested_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inactive account'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER session_account BEFORE INSERT ON sessions FOR EACH ROW EXECUTE FUNCTION require_active_account();
