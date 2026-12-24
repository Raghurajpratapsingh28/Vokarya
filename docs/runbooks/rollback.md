# Rollback

Stop further changes. Record active image digests, migration versions and failure time. Preserve database and file snapshots. Never remove volumes.

For an application-only regression, rebuild the previous reviewed application version with the current compatible migration directory. Verify readiness and smoke tests before restoring service. An old migration directory missing an applied version will fail the drift check.

A failed transactional migration rolls back. For an already committed incompatible change, prefer a new reviewed corrective migration. If recovery from backup is required, restore to an isolated environment, reconcile files and writes since the snapshot, obtain cutover approval and retain the former environment until validated. No automatic down migration or production cutover is provided.
