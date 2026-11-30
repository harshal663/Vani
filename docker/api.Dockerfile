# purpose: Multi-stage glibc container for @vani/api Cloudflare Worker and SessionRoom Durable Object via wrangler dev.
FROM node:22-bookworm-slim AS base

WORKDIR /app
ENV WRANGLER_SEND_METRICS=false

RUN apt-get update \
  && apt-get install -y --no-install-recommends curl ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@10.34.9

FROM base AS deps

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY backend/packages/api-client/package.json backend/packages/api-client/package.json
COPY backend/packages/funnel/package.json backend/packages/funnel/package.json
COPY backend/packages/parser/package.json backend/packages/parser/package.json
COPY backend/packages/refine/package.json backend/packages/refine/package.json
COPY backend/packages/schema/package.json backend/packages/schema/package.json
COPY backend/packages/templates/package.json backend/packages/templates/package.json
COPY backend/workers/api/package.json backend/workers/api/package.json
COPY backend/workers/session-room/package.json backend/workers/session-room/package.json
COPY frontend/doctor/package.json frontend/doctor/package.json
COPY frontend/patient/package.json frontend/patient/package.json

RUN pnpm install --frozen-lockfile --filter @vani/api...

FROM base AS runner

ENV NODE_ENV=development \
    HOME=/tmp \
    XDG_CONFIG_HOME=/tmp/.config \
    WRANGLER_PERSIST_DIR=/data/wrangler

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/package.json ./package.json
COPY --from=deps /app/pnpm-lock.yaml ./pnpm-lock.yaml
COPY --from=deps /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=deps /app/tsconfig.base.json ./tsconfig.base.json
COPY --from=deps /app/backend ./backend

COPY wrangler.toml ./wrangler.toml
COPY backend/migrations ./backend/migrations
COPY backend/packages ./backend/packages
COPY backend/workers/api ./backend/workers/api
COPY backend/workers/session-room ./backend/workers/session-room
COPY docker/api-entrypoint.sh /usr/local/bin/api-entrypoint.sh

RUN chmod 755 /usr/local/bin/api-entrypoint.sh \
  && test -x /app/backend/workers/api/node_modules/.bin/wrangler \
  && mkdir -p /data/wrangler \
  && chown -R node:node /app /data/wrangler

USER node

EXPOSE 8787

HEALTHCHECK --interval=10s --timeout=5s --retries=12 --start-period=25s \
  CMD curl -fsS http://127.0.0.1:8787/v1/health >/dev/null || exit 1

ENTRYPOINT ["/usr/local/bin/api-entrypoint.sh"]
