#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
scratch=$(mktemp -d)
export COMPOSE_PROJECT_NAME="eventra-smoke-$(openssl rand -hex 5)"
export EVENTRA_SECRETS_DIR="$scratch/secrets"
export EVENTRA_ENV_FILE="$scratch/.env.runtime"
export EVENTRA_PORT=0
if command -v cygpath >/dev/null; then
  EVENTRA_SECRETS_DIR=$(cygpath -am "$EVENTRA_SECRETS_DIR")
  EVENTRA_ENV_FILE=$(cygpath -am "$EVENTRA_ENV_FILE")
fi
compose() { docker compose -f "$root/compose.deploy.yaml" "$@"; }
restored_api=
cleanup() {
  if [[ -n "$restored_api" ]]; then docker rm -f "$restored_api" >/dev/null; fi
  compose down --volumes --remove-orphans
  rm -f -- "$scratch/headers" "$scratch/request-ids" "$scratch/.env.runtime"
  # The archive and secrets exist only in this disposable project.
  if [[ -n ${archive:-} ]]; then rm -f -- "$archive"; fi
  for name in postgres-password db-password jwt-secret qr-secret; do
    rm -f -- "$scratch/secrets/$name"
  done
  if [[ -d "$scratch/secrets" ]]; then rmdir -- "$scratch/secrets"; fi
  rmdir -- "$scratch"
}
trap cleanup EXIT
bash "$root/deploy/init-secrets.sh"

docker run --rm --entrypoint node "${EVENTRA_API_IMAGE:-eventra-api:local}" -e '
  const assert = require("node:assert/strict");
  const fs = require("node:fs");
  assert.notEqual(process.getuid(), 0);
  for (const path of ["/app/.env", "/app/prisma", "/app/node_modules/jest"]) {
    assert.ok(!fs.existsSync(path));
  }
'
if ! compose up -d --wait --wait-timeout 120 gateway worker; then
  compose logs --no-color postgres redis migrate api worker gateway
  exit 1
fi
base="http://$(compose port gateway 8080)"
curl -fsS --max-time 5 "$base/api/v1/health/ready" >/dev/null
curl -fsS --max-time 5 "$base/docs-json" >/dev/null
test "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "$base/metrics")" = 404

for _ in {1..12}; do
  curl -fsS --max-time 5 -D "$scratch/headers" -o /dev/null "$base/api/v1/health/live?smoke=redacted-query"
  awk 'tolower($1) == "x-request-id:" {sub(/\r$/, "", $2); print $2}' "$scratch/headers" >> "$scratch/request-ids"
done
test "$(wc -l < "$scratch/request-ids")" -eq 12
mapfile -t replicas < <(compose ps -q api)
test "${#replicas[@]}" -eq 2
for replica in "${replicas[@]}"; do
  docker logs "$replica" 2>&1 | grep -F -f "$scratch/request-ids" >/dev/null
done
if compose logs --no-color gateway | grep -F 'redacted-query' >/dev/null; then
  printf 'Gateway access log contained the probe query\n' >&2
  exit 1
fi
printf 'Nginx served requests from both API replicas\n'

curl -s --http1.1 --max-time 2 -D "$scratch/headers" -o /dev/null \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
  "$base/socket.io/?EIO=4&transport=websocket" || true
grep -Eq '^HTTP/1\.[01] 101 ' "$scratch/headers"
printf 'Socket.IO upgraded to WebSocket through Nginx\n'

sql() { compose exec -T postgres psql -X -Aqt -v ON_ERROR_STOP=1 -U eventra -d "$@"; }
test "$(sql eventra -c 'SELECT NOT rolsuper FROM pg_roles WHERE rolname = current_user')" = t
sql eventra < "$root/deploy/smoke-fixture.sql"
state_query="
  SELECT b.status || '|' || i.reserved || '|' || i.sold || '|' || (o.processed_at IS NOT NULL)
  FROM bookings b
  JOIN booking_items bi ON bi.booking_id = b.id
  JOIN ticket_inventory i ON i.ticket_type_id = bi.ticket_type_id
  JOIN outbox_events o ON o.booking_id = b.id AND o.type = 'BOOKING_EXPIRY'
  WHERE b.request_key = 'deploy-smoke'
"
state=
for _ in {1..30}; do
  state=$(sql eventra -c "$state_query")
  if [[ "$state" == 'EXPIRED|0|0|true' ]]; then break; fi
  sleep 1
done
test "$state" = 'EXPIRED|0|0|true'
printf 'Worker expired the booking and released inventory\n'

archive=$(bash "$root/deploy/database.sh" backup "$scratch")
bash "$root/deploy/database.sh" restore "$archive" eventra_restore_smoke
test "$(sql eventra_restore_smoke -c "$state_query")" = "$state"
test "$(sql eventra_restore_smoke -c 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL')" \
  -eq "$(sql eventra -c 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL')"
if bash "$root/deploy/database.sh" restore "$archive" eventra_restore_smoke >/dev/null 2>&1; then
  printf 'Restore unexpectedly accepted an existing database\n' >&2
  exit 1
fi
restored_api=$(compose run -d --no-deps -e POSTGRES_DB=eventra_restore_smoke api)
ready=
for _ in {1..20}; do
  if docker exec "$restored_api" node -e '
    fetch("http://127.0.0.1:3000/api/v1/health/ready", {signal: AbortSignal.timeout(2000)})
      .then(res => process.exit(res.ok ? 0 : 1)).catch(() => process.exit(1));
  '; then ready=yes; break; fi
  sleep 1
done
test "$ready" = yes
printf 'Backup restored booking, inventory and migration history; a new API passed readiness\n'
