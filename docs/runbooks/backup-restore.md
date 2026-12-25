# Backup and recovery drill

Development commands operate on the local Compose project. Use synthetic data and encrypted local storage. `make backup` writes a **plaintext custom-format database dump** with owner-only permissions to a unique file under `backups/`. Record the printed path only on success. A failed dump must be discarded. The dump excludes cluster roles, recordings, configuration and certificates.

1. Check available disk space. Start the development stack and run `make backup`. Keep the original database running.
2. Run `make restore FILE=backups/pendant.dump.REPLACE_WITH_SUFFIX` using a trusted successful dump. The script creates a timestamped database in the same cluster and uses a single transaction. A name collision or missing file stops the operation. It never switches application traffic. A failed restore may leave an empty database.
3. Run `docker compose -f compose.yaml -f compose.dev.yaml exec -T db psql -U postgres -d NAME_FROM_RESTORE -c 'TABLE schema_migrations'`. Compare checksums, counts and application expectations. Run `db/test.sql` in this restored database as in the test plan. Retain or remove the drill copy only under an explicit cleanup decision.
4. Before production, implement scheduled encrypted backups, integrity verification, separate key custody, off-host storage, expiry and a restore drill on a clean host. Recreate roles first. Quiesce writes for consistent database and recording snapshots. Validate recording hashes, permissions, restore duration and deleted-data exclusions before a reviewed cutover. No production backup automation exists.

## Encrypted database drill

Use an independently verified local GnuPG public key with encryption capability. The host needs Bash, GnuPG and Docker Compose. Keep the recovery key offline or on a separate authorized restore host. The script disables automatic key lookup. Use only full fingerprint values verified through a trusted channel. Never send a private key through Make or environment variables.

1. On the private development project run `BACKUP_RECIPIENT=<verified-fingerprint> make backup-encrypted`, substituting the fingerprint without angle brackets. Keep the returned owner-only `.gpg` file. An unfinished file without the suffix must be treated as failed. No plaintext dump is written.
2. With the corresponding private key available in an authorized GPG agent, run `FILE=backups/pendant.encrypted.REPLACE.gpg make restore-encrypted`. Only restore a trusted dump whose provenance you verified. The helper checks decryption first and restores the stream to a new database. It never changes the running application's target.
3. Verify the ledger and rollback-only SQL checks as above. Protect and account for restored data. Coordinate disposal of the drill database with the operator. The local drill covers database recovery only. Do a separate encrypted file snapshot and restore rehearsal for audio.
4. Before onboarding choose and publish a maximum recovery window, for example 30 days. Schedule rotation of all replicas, off-host access review and deletion reconciliation. The application cannot expire operator-held copies. No scheduled off-host job or guaranteed expiry period is configured.
