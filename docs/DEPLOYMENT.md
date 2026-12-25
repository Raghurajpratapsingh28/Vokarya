# Oracle ARM64 deployment template

No rollout or resource creation is automated. The intended host has 1 OCPU and 6 GB RAM. Use Docker Compose v2 on a supported Linux ARM64 installation. Multi-architecture image indexes are pinned by digest. Recheck image support and security updates before rollout.

```mermaid
flowchart TB
  Provider[OpenAI Responses]
  Client[HTTPS client] -->|80 redirect and 443 TLS| Proxy
  API -. optional HTTPS wakeup .-> Relay[Private notification relay]
  API -->|mail network, TLS 465| Mail[Configured SMTP relay]
  subgraph VM[Oracle ARM64 host]
    subgraph Edge[edge network]
      Proxy[Caddy 2.11.2]
    end
    subgraph Private[internal network]
      API[Fastify port 3000]
      Worker[Single CPU speech worker]
      AI[Text and journal worker]
      D[(PostgreSQL port 5432)]
      M[One-shot migrator]
    end
    Proxy -->|private network, live and v1| API
    API --> D
    M --> D
    Worker -->|queue functions| D
    AI -->|text role| D
    AI -->|text_out only if enabled and opted in| Provider
    D --> PG[(postgres volume)]
    API --> Audio[(recordings volume)]
    Worker -->|read only| Audio
    Worker -->|read only| Weights[(Persistent local models directory)]
    Proxy --> Certs[(caddy_data and caddy_config)]
  end
```

Caddy joins edge and private. PostgreSQL, migration and speech worker use only private. The text worker joins private and text_out. Restrict text_out at the host to required DNS and HTTPS to api.openai.com. Its bridge alone does not enforce an allowlist. The API joins private and mail. The mail bridge enables outbound connectivity and does not by itself restrict destinations. Limit egress with host firewall rules to required DNS and SMTP. In development the API also joins a separate network for its loopback mapping. Production uses the `pendant-prod` project, separate from development. Only Caddy publishes host ports. Configure exactly one trusted proxy hop and prevent direct public access to Fastify.

| Container | Memory ceiling | Notes |
|---|---|---|
| Database | 1 GiB | Limit pool sizes and monitor disk growth |
| API | 384 MiB | Three pooled connections |
| Worker | 3 GiB | 0.70 CPU, one resident model, one inference thread by default |
| Text worker | 256 MiB | 0.15 CPU, two connections, no volume mounts |
| Proxy | 128 MiB | Automatic certificate storage |

Allow remaining memory for the VM, Docker, filesystem cache and migration. Verify performance under load and monitor CPU, OOM kills, volume capacity, backup size and provider spend. Oracle allocations and network charges require account-specific verification.

## Preflight

1. Review [security gates](SECURITY.md), [startup](runbooks/startup.md) and [recovery](runbooks/backup-restore.md). Set up encrypted storage and backups. Restrict SSH to administrators and ingress to 80/443. Never publish PostgreSQL.
2. Place production-only configuration outside source control with mode 0600. Supply independent generated 64-character lowercase hex values for `POSTGRES_PASSWORD`, `WORKER_DB_PASSWORD`, `AI_DB_PASSWORD`, the runtime password in `DATABASE_URL=postgresql://pendant_api:RUNTIME_PASSWORD@db:5432/pendant` and `AUTH_SECRET` and a bare DNS hostname in `PUBLIC_DOMAIN`. Set authenticated SMTP on port 465 using `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` and verified `MAIL_FROM`. Leave `CORS_ORIGINS` empty for native-only clients. Avoid exported variables overriding the file.
3. Run `PROD_ENV_FILE=/secure/path/pendant.env make deploy`. This renders `compose.yaml` with `compose.prod.yaml` quietly. It does not validate DNS, certificates, credential strength, container startup or remote access. Never add the development overlay.
4. Before future rollout, verify images on the host, test Caddy configuration and certificate renewal, back up, review migrations and record previous image digests. Require readiness from inside the private network and HTTPS liveness from outside. Monitor restarts and use [rollback](runbooks/rollback.md) on failure.

Delivery, paid services and DNS changes remain manual future work. No deployment job runs in CI.

## Text processing

Run the [AI preflight](runbooks/ai.md) before enabling the provider. The Compose default starts local journal processing without API calls. Never add a recording mount or speech dependencies to the AI image. Keep the OpenAI key out of the API, speech, migration and database containers. Budget for two connections from one text process, including the heartbeat connection. Recheck the combined 6 GB host budget under real concurrency before production use.

## Recording volume and queue

Run setup before upgrading local Compose so the migrator can enable the independent worker login. Provision a different random 64-character hex password in production. The migrator creates the limited `pendant_worker` role and enables a login on first bundled setup. Coordinate later rotation inside PostgreSQL. The worker receives only its own PG settings. Stage verified weights before starting the worker. Confirm `queue_ready` with one transcribe handler and a supported compute type. See the [worker runbook](runbooks/worker.md). Each worker uses one persistent connection and has a read-only recording mount.

Mount an encrypted, persistent POSIX filesystem at `/recordings`. The API UID 1000 needs read/write access. Set the root directory to UID 1000, GID 10001 and mode 2750 for inherited worker group access. Verify ownership on first startup and after restoration. Owner directories and files use modes 0750 and 0640 or stricter. Both partial and final files live on that same filesystem. Check directory sync and atomic rename support. Keep this path outside the Caddy document tree. Use a single API instance for the initial host.

Allow 512 MiB of free headroom plus room for incoming data and the database. Each owner has a 4 GiB reservation cap, 4,096 unpurged clip slots and 120 simultaneous open clips. Pending reservations charge the entire declared length. Current WAV μ-law consumes about 57.6 MB per recorded hour and PCM consumes 115.2 MB before headers. Size the disk for the backlog and backups. The API applies retention and reconciles unlinks every minute. Monitor the age of pending removals. Monitor [metrics and recovery](runbooks/health.md).

## Companion services

No extra container is required. The API timer processes inbox delivery every ten seconds and retention and erasure every minute. Deploy migration 008 before the new API and rebuild the text image for protected edits. Check the [companion runbook](runbooks/companion.md) before changing switches. The optional relay requires explicit authorization and HTTPS egress to the trusted endpoint through the API outbound network. Restrict egress at the host. Verify credential custody, relay deduplication, provider charges, account routing and mobile permission revocation separately. The relay and AI switches are independent. Keep both false for an offline drill.

Use a separately verified backup recipient and encrypted storage. Follow [backup and restore](runbooks/backup-restore.md). Review aggregate removal backlog before upgrades. The local API project is a development target. Never repoint the development restore helper at a production database.
