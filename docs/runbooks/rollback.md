# Release recovery

Stop changes, protect the database and recording volume, check free space, and record the failed stage, UTC time, migration ledger and image IDs. Keep the host's private state file, previous versioned production settings, local images, release directories and verified model cache. Avoid printing rendered Compose settings.

```bash
cd /opt/pendant
export PENDANT_HOME=/srv/pendant
export PATH="$PENDANT_HOME/tools:$(pg_config --bindir):$PATH"
make observe
```

- A failed source check, build or backup stops replacement. A failed migration stops activation. Investigate the first failure and review the actual ledger before retrying with an approved revision. The migrator validates checksums and uses transactional SQL. Do not edit an applied migration.
- When a candidate is pending and the only problem was transient, correct the infrastructure and run `CONFIRM_RELEASE=resume make resume`. This reuses the recorded candidate. Never edit its inputs in place.
- When the current application is bad after promotion, or a pending candidate cannot pass health, first verify the rollback version supports the expanded schema, current security policy and still-valid credentials. Run the following once. With a pending release the target is the last verified current release. Otherwise it is the previous release.

```bash
CONFIRM_RELEASE=rollback make rollback && make observe
```

The driver verifies the saved manifest, starts application services with their saved configuration and local images, and checks private readiness and HTTPS before updating state. Verify worker pulses, pending removals, p95, queue age, delivery retries and a synthetic authenticated request. Record the result. Do not repeatedly toggle releases. On first deployment there may be no rollback target. Isolate ingress, preserve volumes and repair or resume under operator review. Never discard a pending state just to unblock a deployment.

Application rollback leaves database migrations in place. Prefer a reviewed forward correction if a schema change is incompatible. For data recovery follow [backup and restore](backup-restore.md), reconcile missing writes, revocations and deletion receipts, and separately authorize cutover. Keep the old environment isolated until recovery has been accepted.
