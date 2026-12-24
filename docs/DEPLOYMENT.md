# Oracle ARM64 deployment template

No rollout or resource creation is automated. The intended host has 1 OCPU and 6 GB RAM. Use Docker Compose v2 on a supported Linux ARM64 installation. Multi-architecture image indexes are pinned by digest. Recheck image support and security updates before rollout.

```mermaid
flowchart TB
  Client[HTTPS client] -->|80 redirect and 443 TLS| Proxy
  API -->|mail network, TLS 465| Mail[Configured SMTP relay]
  subgraph VM[Oracle ARM64 host]
    subgraph Edge[edge network]
      Proxy[Caddy 2.11.2]
    end
    subgraph Private[internal network]
      API[Fastify port 3000]
      Worker[Idle Python worker]
      D[(PostgreSQL port 5432)]
      M[One-shot migrator]
    end
    Proxy -->|private network, live and v1| API
    API --> D
    M --> D
    D --> PG[(postgres volume)]
    API --> Audio[(recordings volume)]
    Worker -->|read only| Audio
    Proxy --> Certs[(caddy_data and caddy_config)]
  end
```

Caddy joins edge and private. PostgreSQL, migration and worker use only private. The API joins private and mail. The mail bridge enables outbound connectivity and does not by itself restrict destinations. Limit egress with host firewall rules to required DNS and SMTP. In development the API also joins a separate network for its loopback mapping. Production uses the `pendant-prod` project, separate from development. Only Caddy publishes host ports. Configure exactly one trusted proxy hop and prevent direct public access to Fastify.

| Container | Memory ceiling | Notes |
|---|---|---|
| Database | 1 GiB | Limit pool sizes and monitor disk growth |
| API | 384 MiB | Three pooled connections |
| Worker | 3 GiB | 0.70 CPU, one thread, no inference yet |
| Proxy | 128 MiB | Automatic certificate storage |

Allow remaining memory for the VM, Docker, filesystem cache and migration. Verify performance under load and monitor CPU, OOM kills, volume capacity, backup size and provider spend. Oracle allocations and network charges require account-specific verification.

## Preflight

1. Review [security gates](SECURITY.md), [startup](runbooks/startup.md) and [recovery](runbooks/backup-restore.md). Set up encrypted storage and backups. Restrict SSH to administrators and ingress to 80/443. Never publish PostgreSQL.
2. Place production-only configuration outside source control with mode 0600. Supply independent generated 64-character lowercase hex values for `POSTGRES_PASSWORD`, the runtime password in `DATABASE_URL=postgresql://pendant_api:RUNTIME_PASSWORD@db:5432/pendant` and `AUTH_SECRET` and a bare DNS hostname in `PUBLIC_DOMAIN`. Set authenticated SMTP on port 465 using `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` and verified `MAIL_FROM`. Leave `CORS_ORIGINS` empty for native-only clients. Avoid exported variables overriding the file.
3. Run `PROD_ENV_FILE=/secure/path/pendant.env make deploy`. This renders `compose.yaml` with `compose.prod.yaml` quietly. It does not validate DNS, certificates, credential strength, container startup or remote access. Never add the development overlay.
4. Before future rollout, verify images on the host, test Caddy configuration and certificate renewal, back up, review migrations and record previous image digests. Require readiness from inside the private network and HTTPS liveness from outside. Monitor restarts and use [rollback](runbooks/rollback.md) on failure.

Delivery, paid services and DNS changes remain manual future work. No deployment job runs in CI.
