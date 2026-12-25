#!/bin/sh
set -eu
# Arguments are the release manager's local Compose prefix.
"$@" ps -a
ids=$("$@" ps -q)
[ -n "$ids" ] || { echo 'No running project containers' >&2; exit 1; }
docker stats --no-stream --format '{{.Name}} cpu={{.CPUPerc}} ram={{.MemUsage}}' $ids
df -h .
"$@" exec -T db psql -X -v ON_ERROR_STOP=1 -d pendant -U postgres <<'SQL'
SELECT pg_size_pretty(pg_database_size(current_database())) AS database_size,
       current_setting('max_connections') AS max_connections;
SELECT usename,state,count(*) FROM pg_stat_activity WHERE datname=current_database() GROUP BY 1,2;
SELECT type,status,count(*),count(*) FILTER (WHERE attempts>1) retries,
 max(now()-created_at) FILTER (WHERE status='queued') oldest,
 count(*) FILTER (WHERE lease_until<now()) expired_leases FROM jobs GROUP BY 1,2;
SELECT sum((usage->>'inputs')::bigint) input_tokens,sum((usage->>'outputs')::bigint) output_tokens,
 sum(charged_micros)/1000000.0 charged_inr,
 sum(reserved_micros) FILTER (WHERE charged_micros IS NULL)/1000000.0 reserved_inr
 FROM ai_usage WHERE created_at>=date_trunc('month',now(),'UTC');
SELECT count(*) pending_removals FROM removal_log WHERE completed_at IS NULL;
SELECT status,count(*) FROM reminders GROUP BY 1;
SQL
"$@" logs --no-color --no-log-prefix --tail 500 api worker ai | python3 scripts/metrics.py
