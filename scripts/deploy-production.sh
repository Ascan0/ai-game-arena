#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
ENV_FILE=${1:-$ROOT/.env.production}
COMPOSE_FILE=$ROOT/docker-compose.prod.yml
STATE_DIR=$ROOT/.deploy

if [ ! -f "$ENV_FILE" ]; then
  echo "[deploy] 缺少生产环境文件：$ENV_FILE" >&2
  exit 1
fi

mkdir -p "$STATE_DIR"
chmod 700 "$STATE_DIR"

REVISION=${DEPLOY_REVISION:-$(date -u +%Y%m%dT%H%M%SZ)}
AI_ARENA_IMAGE=${AI_ARENA_IMAGE:-ai-game-arena:$REVISION}
export AI_ARENA_IMAGE

echo "[deploy] 本地发布预检"
SKIP_REMOTE_CHECKS=1 node --env-file="$ENV_FILE" "$ROOT/scripts/release-preflight.mjs"

echo "[deploy] 构建 $AI_ARENA_IMAGE"
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" build web

if [ -f "$STATE_DIR/current-image" ]; then
  cp "$STATE_DIR/current-image" "$STATE_DIR/previous-image"
fi

echo "[deploy] 执行迁移并滚动启动服务"
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" up -d --remove-orphans

echo "[deploy] 公网健康与安全头验收"
node --env-file="$ENV_FILE" "$ROOT/scripts/release-preflight.mjs"

printf '%s\n' "$AI_ARENA_IMAGE" > "$STATE_DIR/current-image"
chmod 600 "$STATE_DIR/current-image"
echo "[deploy] 发布完成：$AI_ARENA_IMAGE"
