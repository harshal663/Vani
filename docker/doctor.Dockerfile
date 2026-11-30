# purpose: Multi-stage glibc container building and serving @vani/doctor Next.js 15 app on port 3001.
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

RUN pnpm install --frozen-lockfile --filter @vani/doctor...

FROM deps AS builder

ARG NEXT_PUBLIC_API_BASE=http://localhost:8787
ARG NEXT_PUBLIC_PATIENT_APP_URL=http://localhost:3000
ARG NEXT_PUBLIC_SHOW_PROVIDER_BANNER=false
ENV NEXT_PUBLIC_API_BASE=${NEXT_PUBLIC_API_BASE} \
    NEXT_PUBLIC_PATIENT_APP_URL=${NEXT_PUBLIC_PATIENT_APP_URL} \
    NEXT_PUBLIC_SHOW_PROVIDER_BANNER=${NEXT_PUBLIC_SHOW_PROVIDER_BANNER}

COPY backend/packages ./backend/packages
COPY frontend/doctor ./frontend/doctor

RUN pnpm --filter @vani/doctor build

FROM base AS runner

ENV NODE_ENV=production \
    HOME=/tmp \
    PORT=3001 \
    HOSTNAME=0.0.0.0

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/backend/packages ./backend/packages
COPY --from=builder /app/frontend/doctor/package.json ./frontend/doctor/package.json
COPY --from=builder /app/frontend/doctor/next.config.ts ./frontend/doctor/next.config.ts
COPY --from=builder /app/frontend/doctor/node_modules ./frontend/doctor/node_modules
COPY --from=builder /app/frontend/doctor/.next ./frontend/doctor/.next

RUN chown -R node:node /app/frontend/doctor/.next

USER node

EXPOSE 3001

HEALTHCHECK --interval=10s --timeout=5s --retries=10 --start-period=15s \
  CMD curl -fsS http://127.0.0.1:3001/ >/dev/null || exit 1

CMD ["pnpm", "--filter", "@vani/doctor", "exec", "next", "start", "-H", "0.0.0.0", "-p", "3001"]
