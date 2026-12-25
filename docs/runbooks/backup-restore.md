# Backup and recovery drill

Development commands operate on the local Compose project. Use synthetic data and encrypted local storage. `make backup` writes a **plaintext custom-format database dump** with owner-only permissions to a unique file under `backups/`. Record the printed path only on success. A failed dump must be discarded. The dump excludes cluster roles, recordings, configuration and certificates.

1. Check available disk space. Start the development stack and run `make backup`. Keep the original database running.
2. Run `make restore FILE=backups/pendant.dump.REPLACE_WITH_SUFFIX` using a trusted successful dump. The script creates a timestamped database in the same cluster and uses a single transaction. A name collision or missing file stops the operation. It never switches application traffic. A failed restore may leave an empty database.
3. Run `docker compose -f compose.yaml -f compose.dev.yaml exec -T db psql -U postgres -d NAME_FROM_RESTORE -c 'TABLE schema_migrations'`. Compare checksums, counts and application expectations. Run `db/test.sql` in this restored database as in the test plan. Retain or remove the drill copy only under an explicit cleanup decision.
4. Before production, implement scheduled encrypted backups, integrity verification, separate key custody, off-host storage, expiry and a restore drill on a clean host. Recreate roles first. Quiesce writes for consistent database and recording snapshots. Validate recording hashes, permissions, restore duration and deleted-data exclusions before a reviewed cutover. The release driver requires an encrypted database backup before every migration. Schedule independent recurring backups.

## Encrypted database drill

Use an independently verified local GnuPG public key with encryption capability. The host needs Bash, GnuPG and Docker Compose. Keep the recovery key offline or on a separate authorized restore host. The script disables automatic key lookup. Use only full fingerprint values verified through a trusted channel. Never send a private key through Make or environment variables.

1. On the private development project run `BACKUP_RECIPIENT=<verified-fingerprint> make backup-encrypted`, substituting the fingerprint without angle brackets. Keep the returned owner-only `.gpg` file. An unfinished file without the suffix must be treated as failed. No plaintext dump is written.
2. With the corresponding private key available in an authorized GPG agent, run `FILE=backups/pendant.encrypted.REPLACE.gpg make restore-encrypted`. Only restore a trusted dump whose provenance you verified. The helper checks decryption first and restores the stream to a new database. It never changes the running application's target.
3. Verify the ledger and rollback-only SQL checks as above. Protect and account for restored data. Coordinate disposal of the drill database with the operator. The local drill covers database recovery only. Do a separate encrypted file snapshot and restore rehearsal for audio.
4. Before onboarding choose and publish a maximum recovery window, for example 30 days. Schedule rotation of all replicas, off-host access review and deletion reconciliation. The application cannot expire operator-held copies. No scheduled off-host job or guaranteed expiry period is configured.

## Managed production project

Run the following as the operator from the [release checkout](../RELEASE.md). The production commands use the recorded release and its own lock. A database dump excludes roles, models, audio, Caddy volumes and secret files.

```bash
cd /opt/pendant
export PENDANT_HOME=/srv/pendant
read -r -p 'Verified public key fingerprint > ' BACKUP_RECIPIENT
export BACKUP_RECIPIENT
make prod-backup
```

The driver streams a PostgreSQL custom dump through local GnuPG, checks both processes, syncs and renames a private partial file. Keep only successful .dump.gpg outputs for recovery. Record its hash, trusted origin, UTC time, commit, schema checksums and matching volume snapshot ID in a protected manifest. Replicate encrypted copies off-host. Verify recovery independently. Set an operator schedule, maximum retention, alert on missed backups and record deletion expiry for all copies before taking private data.

For a consistent full recovery point, block ingress, stop the API, text and speech services after draining writes and keep PostgreSQL running. Hold a maintenance window with deployments disabled. Use the managed Compose project with the exact active release, environment and model path. Take the encrypted dump above and an encrypted filesystem snapshot of the recordings volume while writers are stopped. Preserve POSIX ownership and modes. Protect certificate and secret recovery separately. Restart only the same verified services and check private readiness and job recovery before reopening ingress. A pre-migration dump alone is insufficient for audio recovery.

On an **isolated** managed recovery host with compatible PostgreSQL, matching roles, private volumes, workers and ingress stopped, verify the backup manifest and unlock the offline recovery key locally. Ensure sufficient additional space. Restore one trusted dump.

```bash
cd /opt/pendant
export PENDANT_HOME=/srv/pendant
read -r -p 'Absolute path of verified encrypted dump > ' FILE
export FILE
make prod-restore
```

This verifies decryption and restores into a new timestamped database in the managed cluster. It leaves the original target unchanged. Compare ledger checksums, run rollback-only database tests, verify row counts and match the private snapshot to each live recording's size and digest. Reject symlinks, restore group access and protect the storage parent. Reconcile purges, task cancellations and all removals or revocations since backup. Invalidate sessions, OTPs and export grants. Never allow an old queue to contact a provider before review. Measure elapsed recovery time and verify a synthetic login, search, playback-independent transcript lookup and deletion. A traffic cutover, disposal of the drill data and any key changes require separate approval.
