#!/bin/sh
set -eu
# Preflight only. Running this never starts containers or connects to a VM.
docker compose --env-file "${PROD_ENV_FILE:-.env.production}" -f compose.yaml -f compose.prod.yaml config --quiet
echo "Production configuration rendered. Remote rollout is a future phase."
