#!/bin/sh
set -eu
compose() {
  docker compose -f compose.yaml -f compose.dev.yaml "$@"
}
case "${1:-}" in
  start) compose up -d --build ;;
  stop) compose stop ;;
  status) compose ps -a ;;
  logs) compose logs --tail=80 api worker ai ;;
  migrate) compose run --rm --build migrate ;;
  seed) compose exec -T db psql -X -U postgres -d pendant < db/seed.sql ;;
  backup)
    umask 077
    mkdir -p backups
    file=$(mktemp backups/pendant.dump.XXXXXXXX)
    if compose exec -T db pg_dump -U postgres -d pendant -Fc > "$file"; then
      echo "$file"
    else
      echo "Backup failed. Do not restore $file" >&2
      exit 1
    fi ;;
  restore)
    : "${FILE:?set FILE to a trusted custom dump}"
    [ -s "$FILE" ] || exit 1
    target="pendant_restore_$(date -u +%Y%m%d%H%M%S)"
    compose exec -T db createdb -U postgres "$target"
    compose exec -T db pg_restore --exit-on-error --single-transaction -U postgres -d "$target" < "$FILE"
    echo "Restored to isolated database $target" ;;
  *) echo "Use make start, stop, status, migrate, backup or restore" >&2; exit 2 ;;
esac
