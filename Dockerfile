# syntax=docker/dockerfile:1
# Single image: Fastify serves the REST API and the built frontend.
# The database is Postgres, run separately (docker-compose.yml) and given as DATABASE_URL.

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

# pg_dump for the app's own backups, at the same major version as the Postgres in the Compose
# files (18): a dump must never come from an older client than the server it reads.
RUN apk add --no-cache postgresql18-client

# Uploaded description images land in STORAGE_DIR and backups in BACKUP_DIR; the non-root user must
# be able to write to both (a new named volume copies the folder's owner).
RUN mkdir -p /app/data/images /app/backups && chown -R appuser:appgroup /app/data /app/backups

COPY --from=deps  /app/node_modules ./node_modules
COPY --from=build /app/package.json ./
COPY --from=build /app/packages/shared/package.json ./packages/shared/
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/backend/package.json ./backend/
COPY --from=build /app/backend/dist ./backend/dist
COPY --from=build /app/frontend/dist ./public

USER appuser
ENV STATIC_DIR=/app/public PORT=8080 STORAGE_DIR=/app/data/images
EXPOSE 8080
# 127.0.0.1, not localhost: BusyBox wget resolves localhost to ::1 first and the server listens
# on IPv4 only, so the probe would fail even though the app is up.
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget --spider -q http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "backend/dist/server.js"]
