# Companion operations

## Delivery and recovery

1. Leave `NOTIFICATION_RELAY_ENABLED=false`. Use `make integration` to exercise concurrent delivery with a test adapter. With no relay the API commits a generic notification to the authenticated inbox. Native clients poll on foreground or schedule a local alarm after an explicit choice. Deduplicate by reminder ID across poll and wake events.
2. For an authorized relay, provision consent, routing, data retention, service costs and a destination allowlist outside the repository. Provide `NOTIFICATION_RELAY_URL` as a trusted HTTPS endpoint on port 443 with public IPv4 DNS without credentials, query or fragment and `NOTIFICATION_RELAY_KEY` as an independent 32–256 character URL-safe bearer secret. Set the switch true only after authorization. Recreate the API with restricted DNS and HTTPS egress. Changing this setting can release a backlog. No relay is configured by default.
3. A POST includes a generic message, `recipient` UUID and `id` with the same ID in `Idempotency-Key`. The relay must persist deduplication before returning 2xx. No titles, excerpts, due details or device credentials are sent. Reject redirects. The 1.5 second timeout bounds the owner lock held during delivery. A timeout can follow provider acceptance. A cancellation cannot recall a delivery already accepted.
4. The API scans up to 16 due schedules every ten seconds. Failure retries after 30, 60, 120 and 240 seconds. Five failures mark the reminder failed. Check repeated `delivery_retry` events, database contention, relay access, credential expiry and limits. A user can explicitly schedule a new future time. Disable a misbehaving relay and restart the API to resume inbox-only delivery.
5. The phone must request OS permission, register any authorized push destination with the relay, clear obsolete schedules on edits, revocation or deletion, use generic lock-screen text and reconcile delivery after offline periods. Do not claim phone delivery from the server status alone.

## Lifecycle sweep

Check aggregate state through a private privileged session. Never paste row contents into an incident.

```sql
SELECT status,count(*) FROM deletion_requests GROUP BY status;
SELECT status,count(*) FROM reminders GROUP BY status;
SELECT count(*),min(created_at) FROM removal_log WHERE completed_at IS NULL;
SELECT count(*) FROM recordings WHERE purged_at IS NULL
  AND (deleted_at IS NOT NULL OR audio_expired_at IS NOT NULL);
```

The minute sweep selects up to 32 due retention records per pass and rechecks settings under the owner lock. The clock starts at server reservation creation, independent of capture date. Only a successful transcription job qualifies. Zero audio days means the next eligible sweep. Transcript expiry clears all versions and affected generated evidence even if audio retention is longer. A failed or never-processed clip requires review, retry or explicit deletion. A pending account deletion revokes access regardless of queue state.

On `retention_retry`, `ingestion_maintenance_failed` or persistent cleanup failures, check storage paths, free space, volume identity, grants and migration level. A committed marker precedes file deletion. Both final and partial paths are unlinked and the directory synced before marking purged. Repeating a missing-file unlink is safe. Never synthesize success or redirect a cleanup to client-supplied paths. A pre-ingestion row without an authoritative volume mapping needs a manual check. Keep its account pending until reconciled.

For recording and conversation removals the authenticated owner can poll the removal receipt. Account support can inspect the requested opaque receipt ID in `deletion_requests` using a parameterized privileged lookup after identity verification. The completed receipt keeps timestamps without the account FK. Local phone or pendant copies can still exist. Offline cleanup stays outstanding until the client reconciles independently. Inform the user about the actual backup window, which must be configured by the operator. After restoration reapply later deletions and revoke restored credentials before connecting clients. See [backup controls](backup-restore.md).
