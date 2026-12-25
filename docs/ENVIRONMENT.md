# Environment reference

Use the commented [.env.example](../.env.example) for names. Run `make setup` only for development. For the host release driver use `/srv/pendant/production.env`, owned by the deployment account, mode 0600. Keep it outside all checkouts. Use one unquoted literal per line, no interpolation, spaces, backslashes, dollar signs, hash signs or duplicate assignments. Comments begin at column one. Never paste the file into a log, chat, ticket, Docker build or client. Change the credential at the provider if the literal format is incompatible.

| Variable | Value and boundary |
|---|---|
| DATABASE_URL | `postgresql://pendant_api:RUNTIME_PASSWORD@db:5432/pendant` for the bundled API. Substitute independent 64-character lowercase hex. No external database in the host driver |
| POSTGRES_PASSWORD | Independent 64 hex. PostgreSQL initialization and one-shot migration only |
| WORKER_DB_PASSWORD, AI_DB_PASSWORD | Independent 64 hex per restricted worker. Migrator enables the logins once |
| AUTH_SECRET | Independent random 64 hex for server session and OTP protection. Rotation invalidates authentication |
| SMTP_HOST, SMTP_USER, SMTP_PASSWORD, MAIL_FROM | Approved DNS name, login, independent secret and verified sender. TLS on port 465. Production requires all four. No public test adapter |
| PUBLIC_DOMAIN | Lowercase public DNS name only. Resolve it to the host. No scheme, port or wildcard |
| CORS_ORIGINS | Empty for native use. For future browser access give exact comma-separated HTTPS origins |
| WHISPER_MODEL, WHISPER_COMPUTE_TYPE | tiny or base. auto selects INT8 where available. int8 and float32 may be requested explicitly |
| WHISPER_CPU_THREADS, WHISPER_VAD | Keep one thread on the small host. VAD defaults false |
| EXTERNAL_AI_ENABLED, OPENAI_API_KEY, OPENAI_MODEL | false, empty, gpt-6-luna by default. Only the AI service gets provider settings. Supply an authorized key only with explicit enablement |
| AI_MONTHLY_BUDGET_INR, AI_WARN_PERCENT, AI_INR_PER_USD | Default 100, 80 and 100. Review pricing, FX, taxes and the independent provider cap before enabling |
| AI_INPUT_USD_PER_M, AI_CACHED_USD_PER_M, AI_WRITE_USD_PER_M, AI_OUTPUT_USD_PER_M | Override all four rates together. Required for other models. See [accounting](AI.md) |
| NOTIFICATION_RELAY_ENABLED, NOTIFICATION_RELAY_URL, NOTIFICATION_RELAY_KEY | false, empty, empty. Authorized HTTPS relay on 443 with public IPv4 DNS, no query, credentials or redirects. Independent 32–256 character URL-safe bearer. See [delivery](runbooks/companion.md) |
| API_PORT, RECORDINGS_DIR, WHISPER_MODEL_DIR | Development loopback port and native path overrides only. Compose uses private recordings and read-only /models |
| MIGRATION_USER, MIGRATION_PASSWORD | Optional native migration pair. Leave absent on the bundled host |

Compose sets production mode in the API image, the internal listener, one trusted proxy hop, PostgreSQL worker login fields, CPU mode, concurrency one, health file and read-only mounts. Never pass a dotenv file wholesale to an application container. Docker administrators can read injected environment values. Keep the daemon local and restrict group membership. Development stack values are independent.

## Operator shell

| Name | Use |
|---|---|
| PENDANT_HOME | Absolute, owner-only directory, default /srv/pendant. Keep Docker state, this directory and backups on encrypted storage |
| CONFIG_NAME | production.env or a new versioned name such as production-02.env under that directory. Keep previous files unchanged while rollback is supported |
| REVISION, CONFIRM_RELEASE | Full lowercase 40-hex reviewed commit and exact action deploy, rollback or resume |
| BACKUP_RECIPIENT | Independently verified full local GPG fingerprint for deployment or prod-backup. Provision the public key separately |
| FILE | Trusted encrypted file for prod-restore. Never point development restore at a production stack |
| SAMPLE, MODEL, SOAK_SECONDS | Local permitted input file or directory, tiny or base, 60–3600 seconds. No user samples in Git or ordinary CI |

The release manager assigns image tags and model path, strips inherited service values and uses an exclusive lock. PostgreSQL role passwords do not rotate when a file changes. Plan database or volume changes as a separate backed-up maintenance operation with an operator. Never roll back to a compromised key.
