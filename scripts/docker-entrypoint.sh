#!/bin/sh
set -eu

if [ "$(id -u)" = "0" ]; then
  storage_file=${ROOM_STORAGE_FILE:-}
  if [ -n "$storage_file" ]; then
    storage_dir=$(dirname -- "$storage_file")
    case "$storage_dir" in
      /mnt/workspace/*|/tmp/*)
        mkdir -p -- "$storage_dir"
        chown -R node:node -- "$storage_dir"
        ;;
      *)
        echo "[entrypoint] refusing to change ownership outside an approved storage root" >&2
        exit 1
        ;;
    esac
  fi
  exec su-exec node "$@"
fi

exec "$@"
