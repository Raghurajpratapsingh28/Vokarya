#!/bin/sh
set -eu
# Ephemeral substitution values only. Never print rendered credentials.
export AI_DB_PASSWORD="$(openssl rand -hex 32)"
export WORKER_DB_PASSWORD="$(openssl rand -hex 32)"
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
export DATABASE_URL="postgresql://pendant_api:$(openssl rand -hex 32)@db:5432/pendant"
export AUTH_SECRET="$(openssl rand -hex 32)"
export SMTP_HOST=mail.example.invalid SMTP_USER=example SMTP_PASSWORD="$(openssl rand -hex 32)" MAIL_FROM=otp@example.invalid
export PUBLIC_DOMAIN=example.invalid API_PORT=3000
for overlay in dev prod; do
  docker compose --env-file /dev/null -f compose.yaml -f "compose.$overlay.yaml" config --quiet
done
