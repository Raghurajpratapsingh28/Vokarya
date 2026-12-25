# Oracle release checklist

**Status**  Local release candidate. Require a separate operator decision before publishing code or deploying. The production driver runs on the target machine. CI has no SSH access, deployment credentials, live mail or OpenAI billing. See [P0 traceability](P0.md), [the latest verification record](PROGRESS.md), [network topology](DEPLOYMENT.md) and [environment settings](ENVIRONMENT.md).

## Prepare once

- [ ] Reserve a maintenance window and recovery contact. Confirm a patched 64-bit Linux ARM64 host, 1 OCPU, 6 GB, time synchronization, encrypted persistent Docker root, off-host encrypted backup custody and retention. An empty volume is not a recovery plan. Size for both raw audio and two release builds plus cache and backup space.
- [ ] Restrict SSH, ingress and egress using the [network checklist](DEPLOYMENT.md#preflight). Validate DNS, ports 80 and 443, absence of public API, database and worker ports, and a second SSH session. Confirm the SMTP service permits outbound 465 and the verified sender can receive replies.
- [ ] Use a dedicated unprivileged operator with local Docker access and a reviewed checkout at `/opt/pendant`. Configure read-only Git access to its trusted origin. Use authenticated host key verification. Do not put Git credentials in URLs. A full commit ID must exist on origin. The release script does not commit or push.
- [ ] Install a supported Docker Engine with BuildKit and Compose v2 supporting `up --wait` and `!override` (tested with 2.40.3), Git, Make, curl, OpenSSL, GnuPG, Node 22.24.0 with npm 10.9.9, Python 3.13.18 with venv, and PostgreSQL client and server binaries on PATH. The harness needs initdb and pg_ctl as a non-root user. Use a private, non-production test socket. No host database listener is required.
- [ ] Verify the encryption recipient fingerprint independently. Import only its public key into the operator keyring. Keep the private key offline for recovery. Prepare the host without overwriting a previous configuration.

```bash
cd /opt/pendant
export PENDANT_HOME=/srv/pendant
sudo install -d -m 0700 -o "$(id -un)" -g "$(id -gn)" "$PENDANT_HOME"
export PATH="$(pg_config --bindir):$PATH"
python3 -m venv "$PENDANT_HOME/audit"
"$PENDANT_HOME/audit/bin/pip" install -r scripts/requirements-audit.txt
mkdir -p "$PENDANT_HOME/tools"
for tool in pip-audit openapi-spec-validator; do
  ln -s "$PENDANT_HOME/audit/bin/$tool" "$PENDANT_HOME/tools/$tool"
done
export PATH="$PENDANT_HOME/tools:$PATH"
if [ ! -e "$PENDANT_HOME/production.env" ]; then
  install -m 0600 .env.example "$PENDANT_HOME/production.env"
fi
${EDITOR:-vi} "$PENDANT_HOME/production.env"
python3 worker/weights.py tiny --directory "$PENDANT_HOME/models"
chmod 755 "$PENDANT_HOME/models" "$PENDANT_HOME/models/tiny"
make preflight
```

Use independent 32-byte random secrets generated in a private password manager. See [configuration](ENVIRONMENT.md). Avoid saving command history with secrets. Model files are public weights. The parent directory remains private. Stage Base in its own subdirectory if selected. Stage both caches for comparative benchmarks. Treat `/srv/pendant` as private. Do not mount it wholesale.

## Approve a candidate

- [ ] Review origin, full commit, tracked files, lockfiles, image digests and migration SQL. Pin the trusted driver checkout independently. A fetched commit executes on the host. Never pass untrusted PR input. Require verified CI for that commit and a reviewed ARM64 scan. Use the manual ARM64 job only on a permitted runner. No container registry for application images is required.
- [ ] Confirm the schema change is additive and old binaries can read and write the expanded schema. Review new guards against live data. Before 009, a privileged private check of `SELECT count(*) FROM (SELECT 1 FROM reminders WHERE status='scheduled' GROUP BY user_id,task_id HAVING count(*)>1) x` must return zero. Conflicts require user review. No schedule is silently discarded.
- [ ] Check available RAM and disk before and during builds. The driver requires at least 5 GiB visible total memory, 3,800 MiB available for a cold build including a temporary 3 GiB proxy compiler filesystem and 8 GiB free on both release and Docker filesystems. These are starting floors. Check temporary Postgres and active inference contention. Stop if backlog, OOM or low disk is evident. The database dump requires space equal to twice database size plus 1 GiB.
- [ ] Review encrypted restore evidence and the [audio recovery plan](runbooks/backup-restore.md). Verify SMTP, hardware proof, user consent, network isolation and operator spend limits on an authorized staging account. Keep AI and notifications disabled until provider tests are approved. Run [speech and load checks](TESTING.md#release-drills) before promising throughput.

## Manual deployment on the server

Run only after approval. These prompts collect a public fingerprint and commit ID. The server operator is responsible for ensuring these match the independently reviewed values.

```bash
cd /opt/pendant
export PENDANT_HOME=/srv/pendant
export PATH="$PENDANT_HOME/tools:$(pg_config --bindir):$PATH"
read -r -p 'Verified GPG recipient fingerprint > ' BACKUP_RECIPIENT
read -r -p 'Approved full Git commit ID > ' REVISION
export BACKUP_RECIPIENT REVISION
make preflight && CONFIRM_RELEASE=deploy make deploy && make observe
```

The driver locks the release directory, fetches the exact SHA, extracts a fresh archive, scans sources, installs pinned dependencies, checks generated contracts and runs the isolated integration suite. It builds local tagged images, validates the proxy, model and credentials format, checks Linux ARM64 identities and records hashes of images and effective service definitions. It refuses unexpected public ports, stale rollback inputs or unreviewed database changes. It starts or reuses the database, writes a GPG-encrypted database backup and runs the transaction-locked migration. It replaces changed or stopped application services, waits for private readiness, checks public HTTPS liveness and only then promotes state. Expect a brief interruption. It is a single-host rollout.

Do not modify an existing environment file. For a reviewed change create a new private file, for example `production-02.env`, and export `CONFIG_NAME=production-02.env` before preflight and deployment. Keep the previous settings and model cache available. PostgreSQL version or credential changes need separately planned maintenance and requalification. The production driver targets a fresh managed project. Never use it to adopt unknown volumes or an existing unmanaged project.

## After activation

- [ ] Check `make observe`, private readiness, live certificate chain, external HTTPS and blocked HTTP paths. Check the clean migration ledger, worker pulses, one inference handler, SMTP and authorized end-to-end smoke. Never send real audio in CI.
- [ ] Confirm no unexpected database or worker ports, active provider costs or credential-bearing logs. Record the observed p95 and backlog over a full sample day. Compare billed usage over a week.
- [ ] Keep `state.json`, the two verified release directories, config files, caches and their local images. Keep previous backups under the recovery policy. No automatic pruning or registry publication occurs. Review free space before another rollout.
- [ ] On failure follow [rollback](runbooks/rollback.md). Treat an unresolved migration or privacy incident as a release stop. Never drop a volume or attempt a database downgrade to clear a failed check.
