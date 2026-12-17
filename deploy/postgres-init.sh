#!/usr/bin/env bash
(
  set -eu
  EVENTRA_DB_PASSWORD=$(cat /run/secrets/db_password)
  EVENTRA_DB_PASSWORD=${EVENTRA_DB_PASSWORD%$'\r'}
  test -n "$EVENTRA_DB_PASSWORD"
  export EVENTRA_DB_PASSWORD
  psql -X -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv app_password EVENTRA_DB_PASSWORD
CREATE ROLE eventra LOGIN PASSWORD :'app_password';
ALTER DATABASE eventra OWNER TO eventra;
SQL
)
