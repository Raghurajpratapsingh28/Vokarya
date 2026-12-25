#!/usr/bin/env bash
# Only operate on the local development Compose project. Never materialize a plain dump.
set -euo pipefail
umask 077
database_command() {
  docker compose -f compose.yaml -f compose.dev.yaml exec -T db "$@"
}
private_gpg() {
  gpg --no-options --batch --no-auto-key-locate --no-auto-key-retrieve "$@"
}
case "$1" in
  backup)
    fingerprint=${BACKUP_RECIPIENT:?set the verified local GPG encryption key fingerprint}
    if ! printf '%s\n' "$fingerprint" | grep -Eq '^[a-fA-F0-9]{40}([a-fA-F0-9]{24})?$'; then
      echo 'Expected a full local GPG fingerprint' >&2
      exit 1
    fi
    mkdir -p backups
    partial=$(mktemp backups/pendant.encrypted.XXXXXXXX)
    database_command pg_dump -U postgres -d pendant -Fc |
      private_gpg --trust-model always --recipient "$fingerprint" --encrypt > "$partial"
    mv "$partial" "$partial.gpg"
    printf '%s\n' "$partial.gpg"
    ;;
  restore)
    : "${FILE:?supply a trusted .gpg database dump}"
    [ -f "$FILE" ] && [ -s "$FILE" ] && [ ! -L "$FILE" ] || exit 1
    # Verify the encrypted stream to completion before creating the drill database.
    private_gpg --decrypt < "$FILE" > /dev/null
    target="pendant_restore_$(date -u +%Y%m%d%H%M%S)"
    database_command createdb -U postgres "$target"
    private_gpg --decrypt < "$FILE" |
      database_command pg_restore --exit-on-error --single-transaction -U postgres -d "$target"
    printf '%s\n' "$target"
    ;;
  *) exit 2 ;;
esac
