#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
compose() { docker compose -f "$root/compose.deploy.yaml" "$@"; }

case ${1:-} in
  backup)
    directory=${2:-"$root/deploy/backups"}
    umask 077
    mkdir -p -- "$directory"
    archive=$(mktemp "$directory/eventra-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX.dump")
    trap 'rm -f -- "$archive"' EXIT
    compose exec -T postgres pg_dump -U eventra -d eventra --format=custom --no-privileges > "$archive"
    compose exec -T postgres pg_restore --list < "$archive" > /dev/null
    trap - EXIT
    printf '%s\n' "$archive"
    ;;
  restore)
    archive=${2:-}
    target=${3:-}
    if [[ ! -f "$archive" || ! "$target" =~ ^eventra_restore_[a-z0-9_]{1,40}$ ]]; then
      printf 'Usage: bash deploy/database.sh restore <archive.dump> eventra_restore_<name>\n' >&2
      exit 1
    fi
    compose exec -T postgres pg_restore --list < "$archive" > /dev/null
    compose exec -T postgres createdb -U postgres --owner=eventra -- "$target"
    compose exec -T postgres pg_restore -U postgres --role=eventra --dbname="$target" \
      --no-owner --no-privileges --single-transaction < "$archive"
    printf 'Restored into %s\n' "$target"
    ;;
  *)
    printf 'Usage: bash deploy/database.sh backup [directory] | restore <archive.dump> <new_database>\n' >&2
    exit 1
    ;;
esac
