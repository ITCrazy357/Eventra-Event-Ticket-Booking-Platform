#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
directory=${EVENTRA_SECRETS_DIR:-"$root/deploy/.secrets"}
umask 077
mkdir -p -- "$directory"
for name in postgres-password db-password jwt-secret qr-secret; do
  file="$directory/$name"
  if [[ ! -e "$file" ]]; then
    (set -o noclobber; openssl rand -hex 32 | tr -d '\r\n' > "$file")
  fi
  if ! grep -Eq '^[a-fA-F0-9]{64}$' "$file"; then
    printf 'Invalid hex secret in %s\n' "$file" >&2
    exit 1
  fi
  chmod 0444 -- "$file"
done
