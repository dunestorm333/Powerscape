# syntax=docker/dockerfile:1
# Single image: Fastify serves the REST API and the built frontend (PROJECT_PLAN.md §3.3).

# ---- Build stage ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY frontend/package.json frontend/
COPY backend/package.json backend/
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

# ---- Production dependencies ----
# better-sqlite3 ships prebuilt linuxmusl binaries, so install scripts (an implicit
# node-gyp rebuild) are skipped and no compiler toolchain is needed.
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY frontend/package.json frontend/
COPY backend/package.json backend/
RUN npm ci --ignore-scripts --omit=dev --workspace @powerscape/backend --include-workspace-root

# ---- Production stage ----
FROM node:22-alpine AS production
WORKDIR /app
ENV NODE_ENV=production

# Non-root user for security
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

COPY --from=deps  /app/node_modules ./node_modules
COPY --from=build /app/package.json ./
COPY --from=build /app/packages/shared/package.json ./packages/shared/
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/backend/package.json ./backend/
COPY --from=build /app/backend/dist ./backend/dist
COPY --from=build /app/frontend/dist ./public

# SQLite data directory
RUN mkdir -p /data && chown appuser:appgroup /data
VOLUME ["/data"]

USER appuser
ENV DATABASE_PATH=/data/powerscape.db STATIC_DIR=/app/public PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget --spider -q http://localhost:8080/api/health || exit 1
CMD ["node", "backend/dist/server.js"]
