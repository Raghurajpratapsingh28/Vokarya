\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  hardware uuid := gen_random_uuid();
  second_hardware uuid := gen_random_uuid();
  device uuid := gen_random_uuid();
  recording uuid := gen_random_uuid();
  task uuid := gen_random_uuid();
BEGIN
  INSERT INTO users(id,email) VALUES (owner_id,owner_id||'@example.invalid'),(other_id,other_id||'@example.invalid');
  INSERT INTO hardware_keys VALUES (hardware,decode(repeat('00',32),'hex'),NULL);
  INSERT INTO devices(id,hardware_id,user_id,name) VALUES(device,hardware,owner_id,'test');
  INSERT INTO hardware_keys(hardware_id,public_key) VALUES(second_hardware,decode(repeat('01',32),'hex'));
  BEGIN
    INSERT INTO devices(hardware_id,user_id,name) VALUES(second_hardware,owner_id,'second');
    RAISE EXCEPTION 'Two active pendants accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO sessions(user_id,token,expires_at) VALUES(owner_id,gen_random_uuid()::text,now()+interval '1 hour');
    UPDATE users SET deletion_requested_at=now() WHERE id=owner_id;
    BEGIN
      INSERT INTO sessions(user_id,token,expires_at) VALUES(owner_id,gen_random_uuid()::text,now()+interval '1 hour');
      RAISE EXCEPTION 'Deleted account admitted';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'Inactive account' THEN RAISE; END IF;
    END;
    UPDATE users SET deletion_requested_at=NULL WHERE id=owner_id;
  END;
  INSERT INTO recordings(id,user_id,device_id,clip_id,sequence,capture_start_at,capture_timezone,local_date,duration_ms,codec,size_bytes,checksum,storage_key)
    VALUES(recording,owner_id,device,'test',1,now(),'UTC',current_date,60000,'opus',10,repeat('0',64),recording::text);
  BEGIN
    INSERT INTO recordings(user_id,device_id,clip_id,sequence,capture_start_at,capture_timezone,local_date,duration_ms,codec,size_bytes,checksum,storage_key)
      VALUES(owner_id,device,'test',1,now(),'UTC',current_date,60000,'opus',10,repeat('0',64),device::text);
    RAISE EXCEPTION 'Duplicate clip accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO transcripts(user_id,recording_id,model_version,language,status) VALUES(other_id,recording,'tiny','hi','ready');
    RAISE EXCEPTION 'Foreign recording accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  INSERT INTO jobs(user_id,type,target_id,idempotency_key) VALUES(owner_id,'transcribe',recording,'v1');
  BEGIN
    INSERT INTO jobs(user_id,type,target_id,idempotency_key) VALUES(other_id,'transcribe',recording,'v1');
    RAISE EXCEPTION 'Foreign job accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO jobs(user_id,type,target_id,idempotency_key) VALUES(owner_id,'transcribe',recording,'v1');
    RAISE EXCEPTION 'Duplicate job accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    UPDATE jobs SET status='running' WHERE user_id=owner_id;
    RAISE EXCEPTION 'Missing lease accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO daily_journals(user_id,local_date,timezone,processing_state)
      SELECT owner_id,current_date,'UTC','pending' FROM generate_series(1,2);
    RAISE EXCEPTION 'Duplicate journal accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  INSERT INTO tasks(id,user_id,title,status) VALUES(task,owner_id,'test','suggested');
  UPDATE user_settings SET notifications=true WHERE user_id=owner_id;
  BEGIN
    INSERT INTO reminders(user_id,task_id,scheduled_at,dedupe_key,status) VALUES(owner_id,task,now(),'early','scheduled');
    RAISE EXCEPTION 'Suggested task accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE tasks SET status='confirmed' WHERE user_id=owner_id AND id=task;
  BEGIN
    INSERT INTO reminders(user_id,task_id,scheduled_at,dedupe_key,status) VALUES(other_id,task,now(),'one','scheduled');
    RAISE EXCEPTION 'Foreign task accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO reminders(user_id,task_id,scheduled_at,dedupe_key,status)
      SELECT owner_id,task,now() + i * interval '1 hour','same','scheduled' FROM generate_series(1,2) i;
    RAISE EXCEPTION 'Duplicate reminder accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  INSERT INTO reminders(user_id,task_id,scheduled_at,dedupe_key,status)
    VALUES(owner_id,task,now()+interval '1 hour','window','scheduled');
  BEGIN
    INSERT INTO reminders(user_id,task_id,scheduled_at,dedupe_key,status)
      VALUES(owner_id,task,now()+interval '2 hours','second','scheduled');
    RAISE EXCEPTION 'Second active schedule accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  UPDATE tasks SET due_through=current_date+2 WHERE id=task;
  IF EXISTS(SELECT FROM reminders WHERE task_id=task AND status='scheduled') THEN
    RAISE EXCEPTION 'Deadline window change failed to cancel';
  END IF;
  SET LOCAL ROLE pendant_ai;
  BEGIN
    INSERT INTO tasks(user_id,title,status) VALUES(owner_id,'worker','confirmed');
    RAISE EXCEPTION 'Worker confirmed a new task';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE tasks SET status='confirmed' WHERE id=task;
    RAISE EXCEPTION 'Worker modified a reviewed task';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
END $$;
SET LOCAL ROLE pendant_api;
SELECT id FROM jobs LIMIT 0;
DO $$
BEGIN
  IF has_schema_privilege('public','CREATE') OR has_table_privilege('schema_migrations','UPDATE')
    OR has_table_privilege('hardware_keys','INSERT') OR has_table_privilege('recordings','DELETE')
    OR has_column_privilege('jobs','user_id','UPDATE') OR has_function_privilege('claim_job(text)','EXECUTE') OR has_table_privilege('pendant_worker','users','SELECT') THEN
    RAISE EXCEPTION 'Unexpected runtime privileges';
  END IF;
END $$;
ROLLBACK;
