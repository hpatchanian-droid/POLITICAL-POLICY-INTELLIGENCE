#!/usr/bin/env bash
# Starts a local PostgreSQL 16 cluster for development/testing when the Supabase
# CLI stack (Docker) is not available. Data lives in .local/pgdata (git-ignored).
set -euo pipefail
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
DATA_DIR="${LOCAL_PGDATA:-$(pwd)/.local/pgdata}"
PORT="${LOCAL_PGPORT:-54322}"
RUN_AS=""
if [ "$(id -u)" = "0" ]; then RUN_AS="runuser -u postgres --"; fi

if [ ! -d "$DATA_DIR" ]; then
  mkdir -p "$DATA_DIR"
  [ -n "$RUN_AS" ] && chown -R postgres:postgres "$(dirname "$DATA_DIR")"
  # UTF-8 like Supabase: character functions, case-folding and full-text search must
  # treat accented French text as characters, not bytes.
  $RUN_AS "$PGBIN/initdb" -D "$DATA_DIR" -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/dev/null
fi
if ! $RUN_AS "$PGBIN/pg_ctl" -D "$DATA_DIR" status >/dev/null 2>&1; then
  $RUN_AS "$PGBIN/pg_ctl" -D "$DATA_DIR" -o "-p $PORT -k /tmp" -l "$DATA_DIR/server.log" start >/dev/null
fi
for i in $(seq 1 30); do
  if psql -h 127.0.0.1 -p "$PORT" -U postgres -c 'select 1' >/dev/null 2>&1; then break; fi; sleep 0.5
done
for db in northline northline_test; do
  psql -h 127.0.0.1 -p "$PORT" -U postgres -tc "select 1 from pg_database where datname='$db'" | grep -q 1 \
    || psql -h 127.0.0.1 -p "$PORT" -U postgres -c "create database $db encoding 'UTF8' lc_collate 'C.UTF-8' lc_ctype 'C.UTF-8' template template0" >/dev/null
  enc=$(psql -h 127.0.0.1 -p "$PORT" -U postgres -Atc "select pg_encoding_to_char(encoding) from pg_database where datname='$db'")
  if [ "$enc" != "UTF8" ]; then
    echo "WARNING: database $db uses $enc, not UTF8 (created by an older version of this script)." >&2
    echo "         Recreate it as UTF8 so text behaves as it does on Supabase; see README (Local development)." >&2
  fi
done
echo "Local Postgres running: postgres://postgres:postgres@127.0.0.1:$PORT/northline"
