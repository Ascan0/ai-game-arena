ARG NODE_IMAGE=node:24-alpine
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
RUN apk add --no-cache su-exec
WORKDIR /app

FROM base AS dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY packages/game-core/package.json packages/game-core/package.json
COPY packages/model-gateway/package.json packages/model-gateway/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm config set store-dir /pnpm/store && pnpm install --frozen-lockfile

FROM dependencies AS builder
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

FROM base AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=7860
ENV HOSTNAME=0.0.0.0
# ModelScope Docker Studio mounts this path as its single-instance persistent workspace.
# Production Compose overrides storage with DATABASE_URL.
ENV ROOM_STORAGE_FILE=/mnt/workspace/ai-game-arena/state.json
# Public registration requires a real email provider. Keep casual Studio deployments
# ready by default; docker-compose.prod.yml explicitly overrides this setting.
ENV ACCOUNT_REGISTRATION_ENABLED=false
RUN chown -R node:node /app
COPY --chown=node:node --from=builder /app /app
COPY --chmod=755 scripts/docker-entrypoint.sh /usr/local/bin/ai-arena-entrypoint
WORKDIR /app/apps/web
EXPOSE 7860
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -q -T 3 -O /dev/null http://127.0.0.1:7860/api/ready || exit 1
ENTRYPOINT ["/usr/local/bin/ai-arena-entrypoint"]
CMD ["node", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "7860"]
