#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
ENV_FILE=${1:-$ROOT/.env.production}
COMPOSE_FILE=$ROOT/docker-compose.prod.yml
STATE_DIR=$ROOT/.deploy

if [ ! -f "$ENV_FILE" ]; then
  echo "[rollback] 缺少生产环境文件：$ENV_FILE" >&2
  exit 1
fi
if [ ! -s "$STATE_DIR/previous-image" ]; then
  echo "[rollback] 没有可用的上一版本镜像记录" >&2
  exit 1
fi

CURRENT_IMAGE=$(test -s "$STATE_DIR/current-image" && sed -n '1p' "$STATE_DIR/current-image" || true)
AI_ARENA_IMAGE=$(sed -n '1p' "$STATE_DIR/previous-image")
export AI_ARENA_IMAGE

case "$AI_ARENA_IMAGE" in
  *[!A-Za-z0-9._/:@-]*|'')
    echo "[rollback] 镜像名称格式不合法" >&2
    exit 1
    ;;
esac

echo "[rollback] 回退应用镜像到 $AI_ARENA_IMAGE"
docker image inspect "$AI_ARENA_IMAGE" >/dev/null
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" up -d --no-build --remove-orphans

SKIP_REMOTE_CHECKS=1 node --env-file="$ENV_FILE" "$ROOT/scripts/release-preflight.mjs"
if [ -n "$CURRENT_IMAGE" ]; then
  printf '%s\n' "$CURRENT_IMAGE" > "$STATE_DIR/previous-image"
fi
printf '%s\n' "$AI_ARENA_IMAGE" > "$STATE_DIR/current-image"
chmod 600 "$STATE_DIR/current-image" "$STATE_DIR/previous-image"
echo "[rollback] 回退完成。数据库迁移只允许向前兼容，未执行破坏性降级。"
