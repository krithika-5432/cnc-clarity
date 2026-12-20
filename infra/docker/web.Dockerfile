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
RUN corepack enable && adduser -D -u 10001 web
WORKDIR /repo
COPY --from=build --chown=web /repo /repo
USER web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
EXPOSE 3000
CMD ["pnpm", "--filter", "@cnc-clarity/web", "start"]
