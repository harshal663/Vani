# purpose: Multi-stage glibc container building and serving @vani/patient Next.js 15 app on port 3000.
FROM node:22-bookworm-slim AS base

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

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

RUN pnpm install --frozen-lockfile --filter @vani/patient...

FROM deps AS builder

ARG NEXT_PUBLIC_API_BASE=http://localhost:8787
ARG NEXT_PUBLIC_DEBUG_AUDIO=false
ARG NEXT_PUBLIC_SHOW_PROVIDER_BANNER=false
ENV NEXT_PUBLIC_API_BASE=${NEXT_PUBLIC_API_BASE} \
    NEXT_PUBLIC_DEBUG_AUDIO=${NEXT_PUBLIC_DEBUG_AUDIO} \
    NEXT_PUBLIC_SHOW_PROVIDER_BANNER=${NEXT_PUBLIC_SHOW_PROVIDER_BANNER}

COPY backend/packages ./backend/packages
COPY frontend/patient ./frontend/patient

RUN pnpm --filter @vani/patient build

FROM base AS runner

ENV NODE_ENV=production \
    HOME=/tmp \
    PORT=3000 \
    HOSTNAME=0.0.0.0

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/backend/packages ./backend/packages
COPY --from=builder /app/frontend/patient/package.json ./frontend/patient/package.json
COPY --from=builder /app/frontend/patient/next.config.ts ./frontend/patient/next.config.ts
COPY --from=builder /app/frontend/patient/public ./frontend/patient/public
COPY --from=builder /app/frontend/patient/node_modules ./frontend/patient/node_modules
COPY --from=builder /app/frontend/patient/.next ./frontend/patient/.next

RUN chown -R node:node /app/frontend/patient/.next

USER node

EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=5s --retries=10 --start-period=15s \
  CMD curl -fsS http://127.0.0.1:3000/ >/dev/null || exit 1

CMD ["pnpm", "--filter", "@vani/patient", "exec", "next", "start", "-H", "0.0.0.0", "-p", "3000"]
