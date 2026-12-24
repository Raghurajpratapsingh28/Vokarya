#!/bin/sh
set -eu
# Ephemeral substitution values only. Never print rendered credentials.
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
export API_DB_PASSWORD="$(openssl rand -hex 32)"
export AUTH_SECRET="$(openssl rand -hex 32)"
export SMTP_HOST=mail.example.invalid SMTP_USER=example SMTP_PASSWORD="$(openssl rand -hex 32)" MAIL_FROM=otp@example.invalid
export PUBLIC_DOMAIN=example.invalid API_PORT=3000
for overlay in dev prod; do
  docker compose --env-file /dev/null -f compose.yaml -f "compose.$overlay.yaml" config --quiet
done
