# syntax=docker/dockerfile:1.7
FROM node:24-alpine AS deps
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/api-schema/package.json packages/api-schema/
RUN pnpm install --frozen-lockfile --filter @cnc-clarity/web...

FROM deps AS build
COPY packages/api-schema packages/api-schema
COPY apps/web apps/web
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @cnc-clarity/web build

FROM node:24-alpine
RUN adduser -D -u 10001 web
WORKDIR /repo
COPY --from=build --chown=web /repo /repo
WORKDIR /repo/apps/web
USER web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
EXPOSE 3000
# Start Next.js directly: going through pnpm would make corepack download pnpm on every container start.
# Bind explicitly to all interfaces (Docker sets HOSTNAME to the container id).
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
