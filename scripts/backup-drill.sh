#!/usr/bin/env bash
# Backup and restore drill: proves that a pair of app-made backups restores into a fresh stack.
#
#   scripts/backup-drill.sh            run the whole drill and tear everything down
#   KEEP=1 scripts/backup-drill.sh     leave both stacks running afterwards (remove them with
#                                      scripts/backup-drill.sh down)
#
# It brings up a source stack from docker-compose.prod.yml, fills it through the REST API
# (workspaces, users and an invitation, projects with phases and dependencies, tasks with
# sub-tasks, tags, comments, a pasted image, an archived phase, task and project, an API key),
# presses "Back up now" (POST /api/backups/run) and copies the two zips out of the app-backups
# volume. It then brings up a fresh, empty stack, restores the pair with the README's restore
# commands and compares: row counts in every table, the migrations, a sample of entities read
# through the API, the image bytes, signing in with the restored passwords, and the API key on
# the MCP endpoint.
#
# The stacks are separate Compose projects (ps-drill-src, ps-drill-dst) on 127.0.0.1:38080 and
# :38081, with their own volumes, so a running development or production stack is not touched.
# Needs Docker with Compose v2.24 or newer, curl, jq, unzip and shasum (or sha256sum).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC=ps-drill-src
DST=ps-drill-dst
SRC_PORT="${SRC_PORT:-38080}"
DST_PORT="${DST_PORT:-38081}"
IMAGE=ps-drill-app:latest
WORK="${WORK:-$(mktemp -d "${TMPDIR:-/tmp}/ps-backup-drill.XXXXXX")}"
ADMIN_EMAIL=drill-admin@example.com
# A fresh password per run for the drill's throwaway accounts; nothing outside the drill uses it.
PASSWORD=$(openssl rand -hex 12)
PNG_B64='iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mP8z8DwnwEJMDGgAcQIAAGhAgPvHdT5AAAAAElFTkSuQmCC'

log() { printf '\n== %s\n' "$*"; }
fail() { printf 'DRILL FAILED: %s\n' "$*" >&2; exit 1; }
sha() { if command -v sha256sum >/dev/null; then sha256sum | cut -d' ' -f1; else shasum -a 256 | cut -d' ' -f1; fi; }

# Each stack gets its own secrets, as a separate deployment would, and the same image.
write_override() { # project port
  cat >"$WORK/$1.override.yml" <<EOF
services:
  app:
    image: $IMAGE
    ports: !override
      - "127.0.0.1:$2:8080"
EOF
  [ -f "$WORK/$1.env" ] || cat >"$WORK/$1.env" <<EOF
POSTGRES_PASSWORD=$(openssl rand -hex 16)
SESSION_SECRET=$(openssl rand -hex 32)
INITIAL_ADMIN_EMAIL=$ADMIN_EMAIL
PUBLIC_URL=http://127.0.0.1:$2
EOF
}

# `docker compose -f docker-compose.prod.yml ...` for one of the drill's projects.
dc() { # project args...
  local p="$1"; shift
  docker compose -p "$p" --project-directory "$ROOT" --env-file "$WORK/$p.env" \
    -f "$ROOT/docker-compose.prod.yml" -f "$WORK/$p.override.yml" "$@"
}

down() {
  for p in "$SRC" "$DST"; do
    write_override "$p" 0 2>/dev/null || true
    dc "$p" down -v --remove-orphans >/dev/null 2>&1 || true
  done
}

if [ "${1:-}" = down ]; then down; echo "Drill stacks removed."; exit 0; fi
[ "${KEEP:-}" = 1 ] || trap down EXIT

wait_healthy() { # project port
  for _ in $(seq 1 90); do
    if curl -fsS "http://127.0.0.1:$2/api/health" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  dc "$1" logs app | tail -40
  fail "$1 did not become healthy"
}

# api <base> <cookie-jar> <METHOD> <path> [json] — prints the body, fails on an HTTP error.
api() {
  local base="$1" jar="$2" method="$3" path="$4" body="${5:-}" out code
  out="$(mktemp)"
  if [ -n "$body" ]; then
    code=$(curl -sS -o "$out" -w '%{http_code}' -b "$jar" -c "$jar" -X "$method" -H 'Content-Type: application/json' --data "$body" "$base$path")
  else
    code=$(curl -sS -o "$out" -w '%{http_code}' -b "$jar" -c "$jar" -X "$method" "$base$path")
  fi
  if [ "$code" -ge 400 ]; then cat "$out" >&2; rm -f "$out"; fail "$method $path answered $code"; fi
  cat "$out"; rm -f "$out"
}

table_counts() { # project -> "table count" lines, one per table
  local q
  q=$(dc "$1" exec -T postgres psql -U powerscape -d powerscape -At -c "
    SELECT string_agg(format('SELECT %L, count(*) FROM %I', table_name, table_name), ' UNION ALL ' ORDER BY table_name)
    FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'")
  dc "$1" exec -T postgres psql -U powerscape -d powerscape -At -F ' ' -c "$q ORDER BY 1"
}

migrations() { dc "$1" exec -T postgres psql -U powerscape -d powerscape -At -c 'SELECT name FROM schema_migrations ORDER BY name'; }

register_bootstrap_admin() { # project base jar
  local token
  token=$(dc "$1" logs app 2>/dev/null | grep -o '/invite/[A-Za-z0-9_-]*' | tail -1 | cut -d/ -f3)
  [ -n "$token" ] || fail "no first-admin sign-up link in the $1 logs"
  api "$2" "$3" POST /api/auth/local/register "{\"token\":\"$token\",\"displayName\":\"Drill Admin\",\"password\":\"$PASSWORD\"}" >/dev/null
}

mkdir -p "$WORK"
echo "Working folder: $WORK"
write_override "$SRC" "$SRC_PORT"
write_override "$DST" "$DST_PORT"

# ---------------------------------------------------------------- source stack
log "Building the image and starting the source stack ($SRC, port $SRC_PORT)"
dc "$SRC" build app
dc "$SRC" up -d
wait_healthy "$SRC" "$SRC_PORT"
S="http://127.0.0.1:$SRC_PORT"
A="$WORK/src-admin.jar"; B="$WORK/src-bob.jar"
register_bootstrap_admin "$SRC" "$S" "$A"

log "Filling the source stack through the API"
ADMIN_ID=$(api "$S" "$A" GET /api/auth/me | jq .id)
WS1=$(api "$S" "$A" GET /api/workspaces | jq '.workspaces[0].id')
WS2=$(api "$S" "$A" POST /api/workspaces '{"name":"Drill Second Workspace"}' | jq .id)

INVITE=$(api "$S" "$A" POST /api/invitations "{\"email\":\"bob@example.com\",\"workspaces\":[{\"workspaceId\":$WS1}]}" | jq -r .inviteUrl)
api "$S" "$B" POST /api/auth/local/register "{\"token\":\"${INVITE##*/}\",\"displayName\":\"Bob Builder\",\"password\":\"$PASSWORD\"}" >/dev/null
BOB_ID=$(api "$S" "$B" GET /api/auth/me | jq .id)
api "$S" "$A" POST /api/invitations "{\"email\":\"carol@example.com\",\"workspaces\":[{\"workspaceId\":$WS1},{\"workspaceId\":$WS2}]}" >/dev/null

P1=$(api "$S" "$A" POST "/api/projects?workspaceId=$WS1" '{"name":"Drill Platform","description":"The **main** project","status":"active","startDate":"2027-01-04","predictedEndDate":"2027-03-26"}' | jq .id)
P2=$(api "$S" "$A" POST "/api/projects?workspaceId=$WS1" '{"name":"Drill Launch","startDate":"2027-04-05","predictedEndDate":"2027-05-28"}' | jq .id)
P3=$(api "$S" "$A" POST "/api/projects?workspaceId=$WS2" '{"name":"Drill Side Project","startDate":"2027-02-01","predictedEndDate":"2027-02-26"}' | jq .id)
P4=$(api "$S" "$A" POST "/api/projects?workspaceId=$WS1" '{"name":"Drill Old Project","startDate":"2027-01-04","predictedEndDate":"2027-01-29"}' | jq .id)
api "$S" "$A" POST "/api/projects/$P2/dependencies" "{\"predecessorId\":$P1,\"type\":\"FS\",\"lagDays\":2}" >/dev/null
api "$S" "$A" POST "/api/projects/$P1/members" "{\"userId\":$BOB_ID,\"role\":\"editor\"}" >/dev/null

PH1=$(api "$S" "$A" POST "/api/projects/$P1/phases" '{"name":"Design"}' | jq .id)
PH2=$(api "$S" "$A" POST "/api/projects/$P1/phases" '{"name":"Build"}' | jq .id)
PH3=$(api "$S" "$A" POST "/api/projects/$P1/phases" '{"name":"Abandoned spike"}' | jq .id)
api "$S" "$A" POST "/api/projects/$P1/phases/schedule" "{\"phases\":[{\"id\":$PH1,\"startDate\":\"2027-01-04\",\"endDate\":\"2027-01-29\"},{\"id\":$PH2,\"startDate\":\"2027-02-01\",\"endDate\":\"2027-03-26\"}]}" >/dev/null
api "$S" "$A" POST "/api/phases/$PH2/dependencies" "{\"predecessorId\":$PH1}" >/dev/null
PH4=$(api "$S" "$A" POST "/api/projects/$P3/phases" '{"name":"Only phase"}' | jq .id)

TAG1=$(api "$S" "$A" POST "/api/tags?workspaceId=$WS1" '{"name":"frontend","color":"#3b82f6"}' | jq .id)
TAG2=$(api "$S" "$A" POST "/api/tags?workspaceId=$WS1" '{"name":"urgent","color":"#ef4444"}' | jq .id)

T1=$(api "$S" "$A" POST "/api/projects/$P1/tasks" "{\"phaseId\":$PH1,\"title\":\"Sketch the screens\",\"description\":\"First pass\",\"ownerId\":$BOB_ID,\"status\":\"in_progress\",\"priority\":\"high\"}" | jq .task.id)
api "$S" "$A" POST "/api/projects/$P1/tasks" "{\"phaseId\":$PH1,\"parentId\":$T1,\"title\":\"Login screen\"}" >/dev/null
api "$S" "$A" POST "/api/projects/$P1/tasks" "{\"phaseId\":$PH1,\"parentId\":$T1,\"title\":\"Settings screen\",\"status\":\"done\"}" >/dev/null
T2=$(api "$S" "$A" POST "/api/projects/$P1/tasks" "{\"phaseId\":$PH2,\"title\":\"Wire up the API\",\"reminderAt\":\"2027-02-09T09:00\"}" | jq .task.id)
T3=$(api "$S" "$A" POST "/api/projects/$P1/tasks" "{\"phaseId\":$PH3,\"title\":\"Try the other framework\"}" | jq .task.id)
T4=$(api "$S" "$A" POST "/api/projects/$P1/tasks" "{\"phaseId\":$PH2,\"title\":\"Dropped idea\"}" | jq .task.id)
api "$S" "$A" POST "/api/projects/$P3/tasks" "{\"phaseId\":$PH4,\"title\":\"Side task\"}" >/dev/null
api "$S" "$A" PUT "/api/tasks/$T1/tags" "{\"tagIds\":[$TAG1,$TAG2]}" >/dev/null
api "$S" "$A" POST "/api/tasks/$T2/blockers" "{\"blockerId\":$T1}" >/dev/null

# A pasted image: the bytes go to the attachments folder, the description links to them.
printf '%s' "$PNG_B64" | base64 -d >"$WORK/pixel.png" 2>/dev/null || printf '%s' "$PNG_B64" | base64 -D >"$WORK/pixel.png"
IMG_URL=$(curl -fsS -b "$A" -X POST -H 'Content-Type: application/octet-stream' --data-binary @"$WORK/pixel.png" "$S/api/tasks/$T1/images?name=pixel.png" | jq -r .url)
api "$S" "$A" PATCH "/api/tasks/$T1" "{\"description\":\"First pass\\n\\n![pixel.png]($IMG_URL)\"}" >/dev/null

api "$S" "$A" POST "/api/tasks/$T1/comments" '{"body":"Looks good so far"}' >/dev/null
api "$S" "$B" POST "/api/tasks/$T1/comments" '{"body":"Thanks, login screen next"}' >/dev/null

api "$S" "$A" POST "/api/phases/$PH3/archive" >/dev/null
api "$S" "$A" POST "/api/tasks/$T4/archive" >/dev/null
api "$S" "$A" DELETE "/api/projects/$P4" >/dev/null
KEY=$(api "$S" "$B" POST /api/auth/me/api-keys '{"name":"Drill key","expiresInDays":30}' | jq -r .token)
echo "Admin $ADMIN_ID, Bob $BOB_ID; workspaces $WS1 $WS2; projects $P1 $P2 $P3 $P4 (archived); phase $PH3 archived; image $IMG_URL; ${T3:+task $T3 in the archived phase}"

log "Recording the source state before the backup"
table_counts "$SRC" >"$WORK/src.counts"
migrations "$SRC" >"$WORK/src.migrations"
snapshot() { # base jar out
  {
    api "$1" "$2" GET "/api/projects/$P1" | jq -S 'del(.. | .viewerRole?, .canEdit?)'
    api "$1" "$2" GET "/api/projects?workspaceId=$WS1&includeArchived=1" | jq -S .
    api "$1" "$2" GET "/api/projects/$P1/phases" | jq -S .
    api "$1" "$2" GET "/api/tasks/$T1" | jq -S .
    api "$1" "$2" GET "/api/tasks/$T1/comments" | jq -S .
    api "$1" "$2" GET "/api/archive?workspaceId=$WS1" | jq -S .
    api "$1" "$2" GET "/api/workspaces" | jq -S .
    api "$1" "$2" GET "/api/team" | jq -S .
    api "$1" "$2" GET "/api/invitations" | jq -S .
    api "$1" "$2" GET "/api/tags?workspaceId=$WS1" | jq -S .
  } >"$3"
}
snapshot "$S" "$A" "$WORK/src.snapshot.json"
curl -fsS -b "$A" "$S$IMG_URL" | sha >"$WORK/src.image.sha"

log "Backing up the source stack (Settings > Backups > Back up now)"
api "$S" "$A" POST /api/backups/run >/dev/null
for _ in $(seq 1 60); do
  STATUS=$(api "$S" "$A" GET /api/backups)
  [ "$(jq .running <<<"$STATUS")" = false ] && [ "$(jq '.lastRun != null' <<<"$STATUS")" = true ] && break
  sleep 1
done
jq -e '.lastRun.ok' <<<"$STATUS" >/dev/null || fail "backup run failed: $(jq -r .lastRun.error <<<"$STATUS")"
DB_ZIP=$(jq -r '.backups[0].files[] | select(.kind == "database") | .name' <<<"$STATUS")
FILES_ZIP=$(jq -r '.backups[0].files[] | select(.kind == "attachments") | .name' <<<"$STATUS")
STAMP=${DB_ZIP#powerscape-db-}; STAMP=${STAMP%.zip}
mkdir -p "$WORK/backups"
dc "$SRC" cp "app:/app/backups/$DB_ZIP" "$WORK/backups/"
dc "$SRC" cp "app:/app/backups/$FILES_ZIP" "$WORK/backups/"
ls -l "$WORK/backups"
unzip -l "$WORK/backups/$FILES_ZIP"

# ---------------------------------------------------------------- destination stack
log "Starting a fresh destination stack ($DST, port $DST_PORT) and giving it data of its own"
dc "$DST" up -d
wait_healthy "$DST" "$DST_PORT"
D="http://127.0.0.1:$DST_PORT"
# What the restore must replace: an account, a project, an image, and a table the backup doesn't
# have (as a newer version's migration would leave).
X="$WORK/dst-before.jar"
register_bootstrap_admin "$DST" "$D" "$X"
XP=$(api "$D" "$X" POST /api/projects '{"name":"Destination only","startDate":"2027-01-04","predictedEndDate":"2027-01-29"}' | jq .id)
XPH=$(api "$D" "$X" POST "/api/projects/$XP/phases" '{"name":"Here"}' | jq .id)
XT=$(api "$D" "$X" POST "/api/projects/$XP/tasks" "{\"phaseId\":$XPH,\"title\":\"Destination task\"}" | jq .task.id)
X_IMG=$(curl -fsS -b "$X" -X POST -H 'Content-Type: application/octet-stream' --data-binary @"$WORK/pixel.png" "$D/api/tasks/$XT/images" | jq -r .url)
dc "$DST" exec -T postgres psql -U powerscape -d powerscape -q -c \
  "CREATE TABLE drill_leftover (user_id integer REFERENCES users(id)); INSERT INTO drill_leftover SELECT id FROM users"

log "Restoring the pair with the README's steps"
# The README's commands; dc adds this drill's -p, --env-file and override file.
dc "$DST" cp "$WORK/backups/powerscape-db-$STAMP.zip" app:/app/backups/
dc "$DST" cp "$WORK/backups/powerscape-attachments-$STAMP.zip" app:/app/backups/
dc "$DST" stop app
dc "$DST" run --rm --no-deps app sh -c \
  "unzip -p /app/backups/powerscape-db-$STAMP.zip powerscape.dump > /tmp/powerscape.dump &&
   psql -q -v ON_ERROR_STOP=1 -d \"\$DATABASE_URL\" -c 'SET client_min_messages = warning; DROP SCHEMA public CASCADE; CREATE SCHEMA public;' &&
   pg_restore --no-owner --no-acl --exit-on-error --single-transaction -d \"\$DATABASE_URL\" /tmp/powerscape.dump"
dc "$DST" run --rm --no-deps app sh -c \
  "find /app/data/images -mindepth 1 -delete &&
   unzip -o /app/backups/powerscape-attachments-$STAMP.zip -d /app/data/images"
# Counted before the app starts again, since its jobs may add notifications for what is due.
table_counts "$DST" >"$WORK/dst.counts"
migrations "$DST" >"$WORK/dst.migrations"
dc "$DST" up -d app
wait_healthy "$DST" "$DST_PORT"

# ---------------------------------------------------------------- checks
log "Comparing"
problems=0
check() { # description, command...
  local what="$1"; shift
  if "$@"; then echo "ok    $what"; else echo "FAIL  $what"; problems=$((problems + 1)); fi
}
check "row counts match in every table ($(wc -l <"$WORK/src.counts" | tr -d ' ') tables)" diff "$WORK/src.counts" "$WORK/dst.counts"
check "the same migrations are recorded ($(wc -l <"$WORK/src.migrations" | tr -d ' '))" diff "$WORK/src.migrations" "$WORK/dst.migrations"
DA="$WORK/dst-admin.jar"; DB_="$WORK/dst-bob.jar"
sign_in() ( api "$D" "$1" POST /api/auth/local/login "{\"email\":\"$2\",\"password\":\"$PASSWORD\"}" >/dev/null )
check "the admin signs in with the restored password" sign_in "$DA" "$ADMIN_EMAIL"
check "an invited user signs in with the restored password" sign_in "$DB_" bob@example.com
snapshot "$D" "$DA" "$WORK/dst.snapshot.json"
check "projects, phases, tasks, comments, archive, workspaces, users, invitations and tags read the same through the API" \
  diff "$WORK/src.snapshot.json" "$WORK/dst.snapshot.json"
curl -fsS -b "$DA" "$D$IMG_URL" | sha >"$WORK/dst.image.sha"
check "GET $IMG_URL returns the same bytes" diff "$WORK/src.image.sha" "$WORK/dst.image.sha"
check "the restored API key works on the MCP endpoint" sh -c "curl -fsS -X POST '$D/mcp' -H 'Authorization: Bearer $KEY' \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  --data '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"whoami\",\"arguments\":{}}}' | grep -q 'Bob Builder'"
pending=$(dc "$DST" exec -T postgres psql -U powerscape -d powerscape -At -c "SELECT count(*) FROM invitations WHERE accepted_at IS NULL")
check "only the source's pending invitation is left" [ "$pending" = 1 ]
leftover=$(dc "$DST" exec -T postgres psql -U powerscape -d powerscape -At -c "SELECT to_regclass('drill_leftover') IS NULL")
check "a table the backup doesn't have is gone" [ "$leftover" = t ]
gone=$(api "$D" "$DA" GET "/api/projects?workspaceId=$WS1" | jq '[.projects[] | select(.name == "Destination only")] | length')
check "the destination's own project is gone" [ "$gone" = 0 ]
if dc "$DST" exec -T app test -e "/app/data/images/${X_IMG##*/}"; then img_left=1; else img_left=0; fi
check "the destination's own image file is gone" [ "$img_left" = 0 ]

if [ "$problems" -gt 0 ]; then
  echo "Kept for inspection: $WORK"
  fail "$problems check(s) failed"
fi
log "Drill passed: the backup pair restored completely into a fresh stack"
