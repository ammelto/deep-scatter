# syntax=docker/dockerfile:1

ARG BUN_VERSION=1.3.14

# --- base -------------------------------------------------------------------
FROM oven/bun:${BUN_VERSION}-slim AS base
WORKDIR /app

# --- deps: install once, cache on lockfile ----------------------------------
FROM base AS deps
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# --- dev: hot-reloading Vite server (used by docker-compose) ----------------
FROM deps AS dev
ENV NODE_ENV=development
COPY . .
EXPOSE 5173
CMD ["bun", "run", "dev"]

# --- build: produce the static SPA in /app/dist -----------------------------
FROM deps AS build
ENV NODE_ENV=production
COPY . .
RUN bun run build

# --- production: serve dist + /debug_ingest via Bun -------------------------
FROM base AS production
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
# Only the runtime files are needed — server.ts is dependency-free.
COPY --from=build /app/dist ./dist
COPY server.ts ./
COPY src/server ./src/server
EXPOSE 3000
# Document the debug entrypoint so it is never accidentally firewalled off.
LABEL org.deep-scatter.debug-route="/debug_ingest"
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["bun", "server.ts"]
