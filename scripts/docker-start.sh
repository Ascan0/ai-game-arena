#!/bin/sh
set -eu

start_web() {
  exec node node_modules/next/dist/bin/next start -H 0.0.0.0 -p 7860
}

if [ -n "${DATABASE_URL:-}" ]; then
  start_web
fi

data_root="${ARENA_DATA_DIR:-/mnt/workspace/ai-game-arena}"
pgdata="${data_root}/postgres"
mkdir -p "${pgdata}"
chown -R postgres:postgres "${data_root}"

if [ ! -s "${pgdata}/PG_VERSION" ]; then
  su-exec postgres initdb -D "${pgdata}" --username=arena --auth-local=trust --auth-host=trust
fi

su-exec postgres pg_ctl -D "${pgdata}" -o "-h 127.0.0.1 -p 5432" -w start
su-exec postgres createdb -h 127.0.0.1 -p 5432 -U arena arena 2>/dev/null || true

export DATABASE_URL="postgres://arena@127.0.0.1:5432/arena"
start_web
