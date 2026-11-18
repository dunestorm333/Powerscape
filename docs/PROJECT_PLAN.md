# Powerscape — Project Management Roadmap App

> A modern, animated, React-based project management tool with a Postgres backend,
> dependency-aware timeline scheduling, and phase-based task boards.

---

## 1. Vision & Goals

Powerscape is a **visual roadmap-first** project management application designed for
teams who think in timelines and dependencies. Instead of starting with lists, users
see projects moving along a timeline — dragging one project pushes its dependents
forward automatically.

### Core Principles

| Principle | What it means |
|-----------|---------------|
| **Roadmap-first** | The primary view is a visual timeline, not a backlog. |
| **Dependency-aware scheduling** | Moving a project auto-shifts all downstream projects. |
| **Tasks inside projects** | Every project contains its own tasks with owners. |
| **Fluid & delightful** | Animations, micro-interactions, and sound-free joy. |
| **Self-hosted data** | One Postgres database you run or rent; the app itself keeps no state. |
| **Secure access** | Local accounts + Microsoft Entra SSO. |

---

## 2. Feature Breakdown

### 2.1 Projects & Timeline

```
Q1 2026           Q2 2026           Q3 2026           Q4 2026
│                 │                 │                 │
├─ Project A ───► │                 │                 │
│                 ├─ Project B ───► │                 │
│                 │                 ├─ Project C ──►  │
```

- **Projects** have: name, description, start date, predicted end date, actual end date, status, color tag, **singular owner**.
- **Timeline view** (primary): horizontal scrollable Gantt-style canvas.
- **Project labels** are a block to the left of each bar: the project's colour dot, its title, and — when one is set — its description wrapping below the title over up to two lines (longer text fades with an ellipsis; the full description is in the focus panel). Rows are compact: a project bar is 56px tall in a 75px row and a phase bar 36px in a 44px line, so projects and phases sit close together.
- **Drag-to-move**: grab a project bar and slide it — dependent projects follow.
- **Pinned projects**: a project can be pinned (`is_pinned`) so auto-shift never moves it. A pinned project can't be chained to another project at either end, since the link couldn't move its dates; unpin it to add a link. A link that predates the pin stays, and a shift that would violate a pinned project's constraints is reported as a conflict instead.
- **Zoom levels**: half-year, quarter, month, week.
- **Dates**: all dates are calendar dates (no time component) stored as ISO `YYYY-MM-DD`. Durations and shifts are counted in working days using the workspace's working calendar: Mon–Fri by default, or every day with **Working weekends** on (Settings > General, Phase 6.19). Without working weekends, phases and projects start and end on weekdays. Projects and project phases have dates; tasks carry an optional reminder instead (§2.4).

### 2.2 Dependencies

- Directed acyclic graph (DAG) of project-to-project links.
- Types: Finish-to-Start (default), Start-to-Start, Finish-to-Finish.
- Optional **lag** (positive) or **lead** (negative) in working days per link.
- Visual dependency arrows on the timeline.
- Circular-dependency and self-dependency detection on creation.

### 2.3 Auto-Shift Engine

When a project's dates change:

1. Collect every project downstream of the moved one.
2. Visit them in **topological order**, so each project is computed only after *all* of its predecessors.
3. For each, compute the earliest dates that satisfy *every* incoming constraint (FS/SS constrain the start, FF constrains the end). A project is pushed **later only when a constraint is violated** — moving a project earlier never pulls its dependents back. A finish → start link is met by any start after the predecessor's last day (plus lag), weekends included: a successor on the Saturday after a Friday finish is not pushed, so linking already-ordered projects or phases never moves their dates. A violated link pushes the successor to the next working day.
4. Report conflicts (a pinned project that would need to move) instead of moving it.
5. Before committing, show "this will move N projects" for confirmation; then animate the transition (smooth slide, not jump).

The engine is a pure function in `packages/shared`, used by the frontend for live drag previews and by the backend as the source of truth.

### 2.4 Tasks

Each project contains tasks:

- Task fields: title, description (rich text, with image attachments), **singular owner**, status (To do, In progress, Review, Done), an optional **reminder**, tags and a pinned flag (§2.6).
- **Tasks have no dates.** Dates belong to phases. A task can have a reminder, a date and time in the workspace's time zone, which drives its **Due today** and **Overdue** status and its notifications (§2.6).
- Every task belongs to exactly one **project phase** (below). Phases are the project's checklists; tasks are the items on them.
- **Sub-tasks.** A task can have sub-tasks, one level deep. A sub-task is only To do or Done, has no reminder, stays in its parent's phase and counts toward the phase's progress. A task can't be completed while a sub-task is open, and reopening a sub-task of a Done task sets the task back to Review. Sub-tasks can be reordered, promoted to tasks and moved between tasks, and a task can be made a sub-task of another.
- **Linked tasks.** Two top-level tasks on the same board can be linked: they stay separate cards and share one sub-task list, each ticking its own status per sub-task.
- Owners are users (local or Entra-identity-linked).
- **Subscribers** assigned to the parent project are also assignable to each task (e.g. "review", "notify", "approve" roles).

#### Project phases

> **Terminology.** *Project phases* are the stages inside a project (Research, Design, …).
> They're unrelated to the *development phases* of this plan (§9, "Phase 1: Foundation", …).

Tasks are organised into **phases**, and each phase works as its own checklist: a named list
of tasks that are ticked off as they're done (e.g. "Research", "Design", "Build", "Launch").

- A project can have any number of phases, in a user-defined order. A new project has no
  phases; they are added by hand.
- **Phases have their own dates.** A phase has a start and an end date, set on the project's
  Schedule calendar (one dialog that shows every phase of the project), and they don't follow
  its tasks. A first phase starts on the project's start; a later phase starts and ends on the
  working day after the previous phase ends, until it is scheduled. Phases can't be dragged on
  the roadmap.
- Phases should sit within their project's dates; if a phase would end after the project, the
  user is offered to extend the project (a normal project move, with its own auto-shift and
  confirmation). A phase end that moves later also shifts dependent phases (below), with the
  same confirmation.
- When a phase moves (a project move, a dependency shift or a schedule change), its tasks'
  reminders move by the same number of working days, keeping their time.
- Each task is in exactly one phase. Tasks can be dragged to reorder them within a phase or
  to move them to another phase.
- **Progress.** A phase's tasks act as its progress bar:
  `progress = done tasks ÷ all tasks`. For example, 8 of 10 tasks done in *Research* shows
  **80%** complete. Adding a task lowers the percentage; reopening one lowers it again.
  A phase with no tasks shows "No tasks" rather than a percentage.
- A phase is **complete** at 100% (every task done). An empty phase counts as complete for
  dependencies, so it never blocks anything.
- **Project progress** rolls up the same way across all its phases (done tasks ÷ all tasks in
  the project), so a project with phases at 8/10 and 2/10 is 50% complete.
- On the timeline, expanding a project shows its phases as sub-bars between their start and
  end dates, each filled to its progress percentage, with the project bar filled to the
  project's overall progress. Each phase shows its escalation badge (below).
- A phase can't be deleted while it still has tasks: move or delete them first (the delete
  dialog offers to move them to another phase).

#### Phase escalation

A phase's priority **escalates the closer it gets to its end date and the more of its tasks are
still open**. It uses only data the phase already has (its dates, open vs done tasks), so it needs
no extra input from users. Computed by `phaseEscalation()` in `packages/shared/src/phases.ts` and
returned on every phase as `PhaseDTO.escalation`.

- **Three levels**, the worst that applies:
  - **Overdue**: the phase's end date is before today (workspace time) and at least one of its
    tasks or sub-tasks is still open. Empty phases and all-done phases are never overdue. On the
    end date itself a phase with open tasks is Behind; it becomes Overdue the next day.
  - **Behind**: less done than the share of the phase's date range already elapsed.
  - **On track**: everything else. Personal-board phases are always On track.
- **Shown** as an icon-and-text badge, never colour alone, on the phase header in the focus view
  (`PhaseEscalationBadge`) and on the phase's row on the roadmap (`PhaseSubBars`): amber
  **Behind**, red **Overdue**, nothing when on track.
- **Overdue phases notify the project manager.** The project manager is the project's single
  owner (`projects.owner_id`, §4.1).
  - The owner gets one in-app bell notification, type `phase_overdue` ("“Build” is overdue"), on
    the first reminder-job pass after the phase becomes overdue (`notifyOverduePhases` in
    `reminderJob.ts`). Clicking it opens the project at that phase.
  - Once per overdue episode: `project_phases.overdue_notified_for` records the end date the
    notice was sent for. Once the end date is no longer past (the phase was rescheduled later),
    the marker clears, and the phase notifies again if that later end also passes.
  - It follows the owner's **overdue** switch in Settings > Notifications (Phase 6.55); the marker
    is still set while the switch is off, so turning it on doesn't replay a running episode.
  - Skipped for archived and completed projects, the backlog and the personal board, as
    task overdue notifications are. Blocked phases are notified: a phase held up by its
    predecessors is still late against its dates.
  - Only the owner is notified; subscribers keep their existing milestone notifications.
- **Still open** (§13): whether escalation should affect anything beyond the badge and the
  notification (sorting, task due status).

#### Phase dependencies

Phases can depend on other phases **in the same project** (ordering across projects is
handled by project dependencies, §2.2):

- Dependencies are **finish → start**: phase B depending on phase A means B's work starts
  only when every task in A is done. A phase can depend on several phases; it's waiting until
  all of them are complete.
- **Blocked phases.** While any predecessor phase is incomplete, the phase is shown as
  *Waiting on: A, …* with a lock. Its tasks can be created, edited and reclassified, but can't
  move past **To do** (can't be started or completed) until the phase is unblocked.
- **Dates follow dependencies.** Phase dependencies are scheduled with the same auto-shift
  engine as projects (§2.3), applied to the phases within a project: if a predecessor phase's
  end date moves later, dependent phases move later too (start, end and their tasks' reminders, by working days), with
  the same "this will move N phases" confirmation and undo. Setting a phase's dates (in the project's Schedule dialog) works like moving a project. If a phase would be pushed past the project's end date,
  the dialog says so and offers to extend the project.
- Circular phase dependencies are rejected, using the same cycle check as projects.
- When a phase becomes unblocked, the owners of its tasks are notified that they can start.
- **Re-blocking.** If a predecessor becomes incomplete again (a task is added to it or a done
  task is reopened), the dependent phase shows as waiting again, but tasks already started or
  finished there keep their status; only tasks still in To do are held back.

### 2.5 Subscribers

Every project has **subscribers** — users who are accountable or need visibility, but are not the project owner.

- Subscribers are assigned to the project level.
- Each subscriber gets a **subscriber role**: `reviewer`, `approver`, `notify`, `cc`.
- Subscribers can be assigned to individual tasks within the project:
  - Task-level subscriber assignment **inherits** from the project by default.
  - Task-level overrides are allowed: add a subscriber (or change their role) for one task, or exclude an inherited project subscriber from one task.
- A user has one subscriber role per project (and per task override).
- Subscriber badges appear on the timeline and in project detail views.
- **Notifications** go to subscribers at milestone events (project started, completed, delayed by auto-shift). Delivery is in-app (a `notifications` table + bell icon in the header) and by email (Phase 6.13): each notification type has its own In-app and Email switch in Settings > Notifications, all default on. A workspace-wide master email switch in Settings > Email overrides them: off, no notification email goes to anyone until an admin turns it back on. Nothing is emailed when the workspace has no mail configured.

### 2.6 Task Actions & Due Status

Tasks have no priority field. A floating **task dock** at the bottom centre of the project
focus view, My board and the shared backlog holds the actions a task can be dropped on; the same
actions are in the card's "..." menu and in the task sheet:

- **Pin** takes the task over (its owner becomes the signed-in user) and pins it in a **Pinned**
  group in that user's sidebar, across all projects, ordered by reminder (none last). A pin
  button on the card and in the task sheet does the same, and unpins. A task leaves the group
  when it is unpinned, done, deleted, archived or reassigned. Completed tasks can't be pinned.
- **Backlog** moves the task to the workspace's **shared backlog**: one grid of unscheduled
  tasks for everyone, outside any project phase, with its own saved order. Backlog tasks have
  no reminder and may have no owner.
- **Delegate** opens the owner picker; the task is handed over once another member is chosen,
  and the new owner is notified.
- **My board** and **Roadmap** move the task to the signed-in user's personal board (reassigning
  it to them) or into a project and phase picked in a dialog. Each is offered where the task
  isn't already there.
- **Eliminate** deletes the task after a confirmation, with the usual Undo.

#### Due status

A task shows **Due today** on its reminder's day and **Overdue** once the reminder time has
passed (in the workspace's time zone) until it is done, with an icon and text as well as colour
(amber and red). Done tasks and tasks with no reminder show nothing. The status appears on task
cards and in task detail.

- **Notifications** (Phase 6.55): a task's reminder drives three in-app notifications, sent once
  each to the task's owner and effective subscribers by the reminder job, and skipped for done,
  sub-task, unowned, backlog and archived/completed-project tasks: *almost due*
  (`task_due_soon`, 24 hours before by default), *due* (`task_reminder`, at the reminder) and
  *overdue* (`task_overdue`, 24 hours after by default). Being given a task (`task_delegated`,
  also on creation) or subscribed to one (`task_subscribed`) notifies the person too. Each user
  switches these on or off, and sets the two lead times, in Settings > Notifications.

---

## 3. Architecture

### 3.1 High-Level Stack

```
┌─────────────────────────────────────────────────────┐
│               Frontend (static SPA)                 │
│  React 19 + TypeScript + Vite                       │
│  Motion.dev (animations)                            │
│  TanStack Router (routing)                          │
│  TanStack Query (server state)                      │
│  Zustand (UI-only state)                            │
│  Custom SVG timeline                                │
│  Radix UI + Tailwind (accessible primitives)        │
└──────────────────────┬──────────────────────────────┘
                       │ REST (JSON), same origin
┌──────────────────────▼──────────────────────────────┐
│                    Backend                          │
│  Node.js + TypeScript + Fastify                     │
│  Serves /api/* and the built frontend               │
│  Postgres via postgres.js (connection pool)         │
│  Auth: local (bcrypt) + Microsoft Entra (OIDC)      │
│  Server-side sessions stored in Postgres            │
└─────────────────────────────────────────────────────┘
        ▲
        │ shared types + scheduler (packages/shared)
```

### 3.2 Technology Decisions

| Layer | Choice | Rationale |
|-------|--------|-----------|
| Frontend framework | **React 19** (client-rendered SPA) | Mature ecosystem, great animation library support |
| Language | **TypeScript** | Type safety across frontend + backend |
| Build tool | **Vite** | Fast HMR, great DX |
| Animations | **Motion.dev** | Declarative, spring physics, layout animations; the modern evolution of Framer Motion |
| State management | **TanStack Query** (all server data) + **Zustand** (UI-only: zoom, selection, drag state) | Server data lives in one cache; never duplicated into Zustand |
| Routing | **TanStack Router** | Type-safe routing, file-based codegen |
| UI primitives | **Radix UI** + **Tailwind CSS** | Accessible, composable, customizable |
| Timeline rendering | **Custom SVG** | A Gantt chart is a time axis, not a node graph; full control over bars, arrows and animation. (React Flow is node-graph oriented and fights a fixed time axis.) |
| API style | **REST** | Simple, cacheable, fits TanStack Query; no GraphQL layer needed |
| Backend | **Node.js + Fastify** | Same language as the frontend; shared types and scheduler code |
| Database | **Postgres** via **postgres.js** | Concurrent writers, so the app can run as several replicas; native types (identity, boolean, date, timestamptz, citext, jsonb); managed offerings everywhere. Write actions run as SERIALIZABLE transactions, retried on a serialization failure (Phase 6.5) |
| Sessions | **Server-side sessions** in Postgres, opaque ID in an HTTP-only cookie | Revocable on logout; permissions always read fresh; no Redis needed |
| Auth (local) | **bcrypt** (cost 12) + rate-limited login | Standard, secure |
| Auth (SSO) | **Microsoft Entra ID** via OpenID Connect | Enterprise SSO |
| Shared code | **`packages/shared`** workspace | Types, validation schemas and the auto-shift engine used by both sides |

### 3.3 Docker Container Deployment

The entire application ships as a **single Docker image**: Fastify serves both the
REST API and the built frontend from the same origin. This avoids CORS, cross-origin
cookie issues, and build-time API URL configuration. Deployable on any container
runtime (Docker Engine, Kubernetes, Nomad, etc.), as one replica or several, next to a Postgres
database given as `DATABASE_URL`.

#### Multi-Stage Dockerfile

```dockerfile
# ---- Build stage ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY frontend/package.json frontend/
COPY backend/package.json backend/
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build   # builds shared, frontend (→ frontend/dist) and backend (→ backend/dist)

# ---- Production dependencies ----
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY frontend/package.json frontend/
COPY backend/package.json backend/
RUN npm ci --ignore-scripts --omit=dev --workspace backend --include-workspace-root

# ---- Production stage ----
FROM node:22-alpine AS production
WORKDIR /app
ENV NODE_ENV=production

# Non-root user for security
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

COPY --from=deps  /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/shared/package.json ./packages/shared/
COPY --from=build /app/backend/dist ./backend/dist
COPY --from=build /app/backend/package.json ./backend/
COPY --from=build /app/frontend/dist ./public

USER appuser
ENV STATIC_DIR=/app/public PORT=8080
EXPOSE 8080
CMD ["node", "backend/dist/server.js"]
```

In local development the image is not used: `npm run dev` runs the Vite dev server
with a proxy from `/api` to the Fastify process, keeping everything same-origin, and the API
uses the Compose `postgres` service on `localhost:5432` (started by `npm run dev`).

#### Deployment Considerations

| Concern | Approach |
|---------|----------|
| **State persistence** | All state is in Postgres: the Compose `postgres` service (pinned major version, named volume `postgres-data`), or a managed database. The app container is stateless. |
| **Secrets** | Injected via environment variables at runtime (SESSION_SECRET, Entra credentials) |
| **Environment** | `APP_ENV` (`development` / `staging` / `production`, defaulting from `NODE_ENV`) is served at the public `GET /api/config`; while an instance isn't production the UI shows the environment in red on a white rounded pill under the app name, so staging is never mistaken for production and the label stays readable on a coloured project header. One image serves both: only the variable differs |
| **Database connection** | `DATABASE_URL` (required in production) and `DATABASE_POOL_SIZE` (default 10 per instance). The server refuses to start, with a message saying why, if the URL is missing or the database can't be reached |
| **Health checks** | `/api/health` endpoint returning `{ status: "ok" }` after a trivial DB query; the app waits for the database's own health check in Compose |
| **Scaling** | **Several replicas** behind a load balancer. The reminder job and the expired-session purge run on one instance at a time (Postgres advisory locks); the login and registration rate limit is per instance |
| **Updates** | Rolling updates are fine: instances share nothing but the database |
| **Migrations** | Run automatically at startup, one transaction per file, under an advisory lock so replicas starting together apply each file once |
| **Backups** | Postgres's job: `pg_dump` / `pg_restore` (see the README), or the hosting provider's managed backups. The app has no backup schedule of its own |
| **Mail** | Optional outbound email for invitations and password resets (Phase 6.10): `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SECURE`, `MAIL_FROM`. With the host and sender unset the app sends nothing and links are copied and sent by hand; a half-set configuration stops the app at startup. `SMTP_AUTH=oauth2` (Phase 6.23) signs in with SMTP XOAUTH2 instead of a password, from `SMTP_OAUTH_CLIENT_ID`, `SMTP_OAUTH_CLIENT_SECRET`, `SMTP_OAUTH_TOKEN_URL`, `SMTP_OAUTH_SCOPE` and an optional `SMTP_OAUTH_REFRESH_TOKEN` (Microsoft 365 and Google Workspace; see the README). Emailed links are built from `PUBLIC_URL`; the sender domain needs SPF, DKIM and DMARC (see the README) |
| **Resource limits** | 512 MB RAM + 1 CPU core (sensible default) |

#### docker-compose.yml

```yaml
services:
  postgres:
    image: postgres:18-alpine
    environment:
      - POSTGRES_USER=powerscape
      - POSTGRES_PASSWORD=${POSTGRES_PASSWORD:-powerscape}
      - POSTGRES_DB=powerscape
    ports:
      - "127.0.0.1:5432:5432" # for npm run dev and the seed script
    volumes:
      - postgres-data:/var/lib/postgresql
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U powerscape -d powerscape"]

  app:
    build: .
    ports:
      - "8080:8080"
    environment:
      - DATABASE_URL=postgres://powerscape:${POSTGRES_PASSWORD:-powerscape}@postgres:5432/powerscape
      - SESSION_SECRET=${SESSION_SECRET}
      - PUBLIC_URL=${PUBLIC_URL:-http://localhost:8080}
      - APP_ENV=${APP_ENV:-}
      - ENTRA_TENANT_ID=${ENTRA_TENANT_ID}
      - ENTRA_CLIENT_ID=${ENTRA_CLIENT_ID}
      - ENTRA_CLIENT_SECRET=${ENTRA_CLIENT_SECRET}
      # Optional mail (Phase 6.10): unset = no email, links are copied and sent by hand.
      - SMTP_HOST=${SMTP_HOST:-}
      - SMTP_PORT=${SMTP_PORT:-}
      - SMTP_USER=${SMTP_USER:-}
      - SMTP_PASSWORD=${SMTP_PASSWORD:-}
      - SMTP_SECURE=${SMTP_SECURE:-}
      - MAIL_FROM=${MAIL_FROM:-}
      # OAuth mail sign-in (Phase 6.23): SMTP_AUTH=oauth2 uses these instead of SMTP_PASSWORD.
      - SMTP_AUTH=${SMTP_AUTH:-}
      - SMTP_OAUTH_CLIENT_ID=${SMTP_OAUTH_CLIENT_ID:-}
      - SMTP_OAUTH_CLIENT_SECRET=${SMTP_OAUTH_CLIENT_SECRET:-}
      - SMTP_OAUTH_TOKEN_URL=${SMTP_OAUTH_TOKEN_URL:-}
      - SMTP_OAUTH_SCOPE=${SMTP_OAUTH_SCOPE:-}
      - SMTP_OAUTH_REFRESH_TOKEN=${SMTP_OAUTH_REFRESH_TOKEN:-}
    depends_on:
      postgres:
        condition: service_healthy
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "wget", "--spider", "-q", "http://127.0.0.1:8080/api/health"]

volumes:
  postgres-data:
```

`docker-compose.prod.yml` adds resource limits and log rotation on top of this file, requires
`POSTGRES_PASSWORD`, and stops publishing the database port.

---

## 4. Data Model

### 4.1 Entity-Relationship

Calendar dates are Postgres `date` columns and moments are `timestamptz` (to the millisecond);
both reach the code, and the API, as ISO strings (`YYYY-MM-DD`, ISO-8601 UTC). Reminders are a
wall-clock `timestamp` in the workspace time zone, read as `YYYY-MM-DDTHH:mm`. Foreign keys are
enforced. Users are **deactivated, never deleted**,
so `owner_id NOT NULL` references always resolve; reassign ownership before deactivating.

```
users
├── id (PK)
├── email (unique, case-insensitive)
├── display_name
├── password_hash (nullable — null for Entra-only)
├── system_role (enum: admin, member)  — admins manage users, SSO and settings
├── is_active (boolean, default true)  — deactivated users cannot sign in
├── avatar_url (nullable)
├── accent_color (hex, default the app's indigo)  — the user's profile colour, shown on their avatar
└── created_at

user_identities (external SSO identities)
├── id (PK)
├── user_id (FK → users, ON DELETE CASCADE)
├── provider (enum: entra)
├── tenant_id                      — Entra `tid` claim
├── subject_id                     — Entra `oid` claim (immutable)
├── created_at
└── UNIQUE(provider, tenant_id, subject_id)

sessions
├── id (PK, random 256-bit token, stored hashed)
├── user_id (FK → users, ON DELETE CASCADE)
├── created_at
├── last_seen_at
└── expires_at                     — sliding 7-day expiry, absolute 30-day cap

invitations
├── id (PK)
├── email
├── token_hash
├── invited_by (FK → users, nullable — NULL for the bootstrap invitation)
├── system_role (enum: admin, member)
├── expires_at
└── accepted_at (nullable)

projects
├── id (PK)
├── owner_id (FK → users, ON DELETE RESTRICT) — **singular owner, NOT NULL**
├── name
├── description (TEXT)
├── color_tag (string)
├── status (enum: planning, active, completed, archived)
├── start_date (date, NOT NULL)
├── predicted_end_date (date, NOT NULL) — CHECK(predicted_end_date >= start_date)
├── actual_end_date (date, nullable) — set when status = completed
├── is_pinned (boolean, default false) — auto-shift never moves pinned projects
├── created_at
└── updated_at

dependencies
├── id (PK)
├── source_project_id (FK → projects, ON DELETE CASCADE)  — predecessor
├── target_project_id (FK → projects, ON DELETE CASCADE)  — successor
├── dependency_type (enum: FS, SS, FF)
├── lag_days (integer, default 0)  — working days; negative = lead
├── CHECK(source_project_id <> target_project_id)
└── UNIQUE(source_project_id, target_project_id)

tasks
├── id (PK)
├── project_id (FK → projects, ON DELETE CASCADE)
├── phase_id (FK → project_phases, ON DELETE RESTRICT, NOT NULL) — must belong to the same project
├── parent_id (FK → tasks, ON DELETE CASCADE, nullable) — set on a sub-task (one level deep)
├── order_index (integer)                 — position within the phase, or among a task's sub-tasks
├── owner_id (FK → users, ON DELETE RESTRICT) — **singular owner**; NULL only in the shared backlog
├── title
├── description (TEXT)
├── status (enum: todo, in_progress, review, done)
├── is_pinned (boolean, default false)    — pinned in its owner's sidebar
├── reminder_at (timestamp, nullable)     — wall-clock time in the workspace time zone; top-level tasks only
├── linked_with_id (nullable)             — the task this one shares its sub-task list with
├── archived_at (timestamp, nullable)     — set while the task is archived
├── completed_at (timestamp, nullable)    — set when status becomes done
├── created_at
└── updated_at

project_phases (each phase is a checklist of tasks)
├── id (PK)
├── project_id (FK → projects, ON DELETE CASCADE)
├── name
├── description (TEXT)
├── order_index (integer)
├── start_date (date, NOT NULL)
├── end_date (date, nullable)            — set on the Schedule calendar; NULL only on the personal
│                                          board and in the backlog, whose phases have no dates;
│                                          CHECK(end_date IS NULL OR end_date >= start_date)
│                                          (progress is computed from its tasks, not stored)
├── overdue_notified_for (date, nullable) — the end date the phase_overdue notification was sent for
├── unblocked_at (timestamp, nullable)   — when its last predecessor completed; drives
│                                          "you can start" notifications
├── created_at
└── updated_at

phase_dependencies (finish → start, within one project)
├── id (PK)
├── source_phase_id (FK → project_phases, ON DELETE CASCADE) — predecessor
├── target_phase_id (FK → project_phases, ON DELETE CASCADE) — successor
├── CHECK(source_phase_id <> target_phase_id)
└── UNIQUE(source_phase_id, target_phase_id)
     (same-project and no-cycles rules are enforced by the service layer)

project_members (join table — access control)
├── project_id (FK → projects, ON DELETE CASCADE)
├── user_id (FK → users)
├── role (enum: viewer, editor, admin)
└── PRIMARY KEY(project_id, user_id)

subscribers (join table — accountability/visibility, not access)
├── id (PK)
├── project_id (FK → projects, ON DELETE CASCADE)
├── user_id (FK → users)
├── subscriber_role (enum: reviewer, approver, notify, cc)
└── UNIQUE(project_id, user_id)

task_subscribers (per-task overrides of project subscribers)
├── id (PK)
├── task_id (FK → tasks, ON DELETE CASCADE)
├── user_id (FK → users)
├── subscriber_role (enum, nullable) — NULL when is_excluded
├── is_excluded (boolean, default false) — true removes an inherited subscriber
└── UNIQUE(task_id, user_id)

notifications
├── id (PK)
├── user_id (FK → users, ON DELETE CASCADE)  — recipient
├── type (enum: project_started, project_completed, project_delayed, phase_unblocked, project_schedule_conflict, task_overdue, phase_overdue, ...)
├── entity_type
├── entity_id
├── payload (JSON)
├── read_at (nullable)
└── created_at

audit_log (also backs undo)
├── id (PK)
├── user_id (FK → users)
├── batch_id                       — phases the rows written by one action
│                                    (e.g. a move plus all its auto-shifts) for undo
├── action (enum: project_moved, dependency_added, task_created, ...)
├── entity_type
├── entity_id
├── old_values (JSON)
├── new_values (JSON)
└── created_at
```

#### Access rules

- **System admins** can see and manage everything.
- A project's **owner** is always treated as a project `admin` (stored as a `project_members` row, kept in sync on ownership change).
- **Project members** get access by role: `viewer` reads, `editor` edits projects, project phases (including phase dependencies) and tasks, `admin` also manages members, subscribers and project dependencies.
- **Subscribers** get read access to the project and receive notifications, but no edit rights unless they are also members.
- Dependencies between two projects require `editor` on both.

#### Subscriber resolution (per task)

Effective subscribers = project subscribers − task rows with `is_excluded = true`
\+ task rows with `is_excluded = false` (a task row's role overrides the project role).

### 4.2 Postgres Schema (DDL)

The 1.0 schema is one migration, `backend/src/db/migrations/001_init.sql`. Databases from before
1.0 are not converted. It uses native types:

- `integer GENERATED BY DEFAULT AS IDENTITY` ids (undo can put a deleted row back with its id),
  and `INSERT ... RETURNING` to read the new id;
- `boolean` flags (`is_active`, `is_pinned`, `is_backlog`, `is_excluded`);
- `date` for calendar dates, `timestamptz(3)` for moments, `timestamp(0)` for reminders;
- `citext` for emails and tag names, so they are unique regardless of case;
- `jsonb` for audit snapshots and notification payloads;
- CHECK constraints for enums, date order and colours, and indexes on every foreign key.

Later schema changes are new numbered migrations in the same folder, applied automatically at
startup (`schema_migrations`, one transaction per file, under an advisory lock).

---

## 5. UI/UX Design

### 5.1 Views

| View | Description |
|------|-------------|
| **Roadmap (Timeline)** | Primary view — horizontal scrollable Gantt chart with project bars, dependency arrows, and drag handles. Each project row is a label block to the left of its bar: colour dot, title, and up to three lines of description when one is set (§2.1). |
| **Project Focus** | Opening a project zooms its bar out into a view that fills the window below the header, in the project's colour, covering the roadmap (§5.5). Shows the project's phases laid out across its dates, each with its tasks as a checklist (progress bar and percentage, "Waiting on" badges, phase dependencies, due status), overall project progress, and the project's details, members, **subscribers (project + task level)** and project dependencies. |
| **My board** | A private board per user, laid out like a project's focus view, without phase links or dates. |
| **Shared Backlog** | One workspace-wide grid of unscheduled tasks. |
| **Team Overview** | Per-user workload view (open tasks assigned, tasks per project). |
| **Archived** | Archived projects and tasks, to restore or delete permanently. |
| **Settings** | Account, notifications, tags, SSO configuration, team management. |
| **Profile** | The user's own account and preferences, opened by clicking the user's badge in the header (not a sidebar page) and closed by a ✕ that goes back: display name, profile accent colour, appearance (theme), notification preferences, email change and password. |

### 5.2 Interaction Design

**Rule: task actions in both places.** Every action in a task card's context menu ("..." on the
card) must also exist in the task's focus view, the task sheet (apart from "Open…" itself), and
a new action is added to both together. This is also written in `AGENTS.md`.

#### Opening a Project (focus view, detailed in §5.5)

```
User clicks a project bar (or presses Enter on it)
  ↓
The bar lifts and expands from its exact position into a full-screen view under the
header; its colour floods it, then settles into a tinted surface with a header in
the project colour
  ↓
At the same time the roadmap behind is covered by the opaque view
  ↓
The view's contents fade in, staggered: header → phases (left to right) → tasks
  ↓
Esc, the close button or browser Back reverses it:
the view shrinks back into the bar and the roadmap comes back into focus
```

#### Timeline Dragging

```
User grabs Project A's bar
  ↓
Motion.dev springs the bar to new position; the shared scheduler previews
dependent shifts as ghost bars while dragging
  ↓
On release, if other projects would move, show "This will move N projects"
(listing any conflicts with pinned projects) and ask for confirmation
  ↓
On confirm, the server applies the move in one transaction
  ↓
Dependent projects (B, C) animate forward with staggered delays
  ↓
An "Undo" toast reverts the whole move in one click
```

#### Project Phases

```
User ticks a task in a phase's checklist
  ↓
Checkbox animates; the phase's progress bar fills to the new percentage
("5 / 7 · 71%"), and the project's overall progress updates
  ↓
When the last task in a phase is ticked, the phase collapses to a "Complete" state,
and any phases that depended on it unlock with a brief highlight
  ↓
Owners of tasks in the unlocked phases are notified that they can start

User saves phase dates in the Schedule calendar, or adds a "Depends on" phase
  ↓
If other phases must shift, the same "this will move N phases" confirmation as the timeline
```

### 5.3 Visual Style

- **Color palette**: Dark mode primary, with vibrant project color tags.
- **Typography**: Inter or Geist Sans (modern, clean).
- **Animation philosophy**:
  - Spring-based motion (natural, not linear).
  - Layout animations for project repositioning (`layoutId` in Motion.dev).
  - Staggered animations for dependent project shifts.
  - Micro-interactions on hover, click, and completion.
  - **Completion confetti**: the edit that lands a phase's last open task rains a short burst of
    project-coloured confetti from the top edge of the screen, over whatever surface the task is
    on (the canvas or the task sheet). It is one throwaway, pointer-transparent canvas that
    removes itself when the last piece falls; with reduced motion it doesn't play.
  - **Focus, don't navigate**: drilling into something (a project, then a task) zooms it
    forward from where it sits, so users never lose their place. Closing reverses the same
    motion.
  - Respect `prefers-reduced-motion`: zooms become short cross-fades.
  - **Tab transitions**: switching between the top-level tabs (Roadmap, My board, Team,
    Settings) fades the current page out and rises the next into place. Inside a project's
    focus panel, switching between **Phases** and **Details** crossfades the same way, with
    one underline sliding between the two tabs. With reduced motion both become a short
    opacity-only fade (no travel). The roadmap stays mounted under project URLs — switching
    tabs is keyed per page, not per URL. The project focus panel's Phases ↔ Details toggle reuses the same
    crossfade.
- **Iconography**: Lucide React (clean, consistent).

### 5.4 Component Hierarchy (Frontend)

```
App
├── AppShell (sidebar + main content)
│   ├── Sidebar (nav, pinned tasks)
│   ├── Header (search, user menu, notifications)
│   └── MainContent
│       ├── TimelineView
│       │   ├── TimelineCanvas (SVG)
│       │   │   ├── ProjectBar (draggable; filled to overall progress, expands to PhaseBars)
│       │   │   ├── PhaseBar (draggable; filled to phase progress, "behind" marker)
│       │   │   ├── DependencyChain
│       │   │   └── TimelineGrid (months, quarters)
│       │   └── TimelineControls (zoom, today button)
│       ├── ProjectFocusOverlay (route /projects/:id, rendered over TimelineView; §5.5)
│       │   ├── FocusPanel (shared-element zoom from ProjectBar; project-colour theme)
│       │   ├── ProjectFocusHeader (status, dates, progress, badges, actions)
│       │   ├── PhaseCanvas (Horizontal | Vertical layouts)
│       │   │   ├── PhaseRuler (project date ruler)
│       │   │   └── PhaseDependencyArrows
│       │   ├── TaskDetailSheet (second-level focus)
│       │   ├── Inspector (tabs: Details, Members, Subscribers, Dependencies, Activity)
│       │   ├── ProjectPhases
│       │   │   └── ProjectPhase (a checklist: dates, ProgressBar, blocked state, drag to reorder)
│       │   │       ├── PhaseDependencies ("Waiting on" chips, add/remove links)
│       │   │       └── TaskRow (checkbox; DueStatus, owner; expands to TaskDetail)
│       │   └── MembersPanel
│       │   └── SubscribersPanel
│       │       ├── ProjectSubscribers (inherited from project)
│       │       ├── TaskSubscribers (inherited + per-task overrides)
│       │       └── SubscriberBadge (with role indicator)
│       ├── PersonalBoardPage, BacklogPage, ArchivedPage
│       └── Settings
└── Modals (Add Project, Add Task, Confirm Shift, Assign Subscriber, etc.)
```

### 5.5 Project Focus View

Opening a project doesn't navigate away from the roadmap. The project **zooms forward out of
its bar** into a working view that fills the whole window under the header.

#### Transition

- **Zoom from the bar.** The view is a shared-element transition from the project's bar
  (Motion `layoutId`): it starts at the bar's exact on-screen rectangle and springs out to its
  full size under the header (~450 ms, slight overshoot). Closing runs it in reverse into the
  bar's *current* position (it may have moved); if the bar is off-screen, the timeline scrolls
  it into view first, or the view simply fades out if it can't be shown.
- **Inherit the colour.** At the start of the zoom the view is the bar's solid colour; as it
  grows, the colour settles into:
  - a header band in the project colour (title text in white or near-black, whichever
    contrasts better with that colour);
  - a surface tinted with the project colour (≈6–10% mixed into the theme's surface
    colour, so it works in light and dark themes);
  - the project colour as the accent for progress bars, checkboxes, focus rings and
    phase/task highlights inside the view.
- **Cover the roadmap.** While the view is open it covers the whole roadmap (it is opaque, so
  there is no dimming), and the header above it stays visible and usable (§5.3). The header
  itself takes the project's colour while the view is open, so the titlebar reads as the top
  edge of the view; the roadmap stays mounted but is inert (no hover, drag or keyboard focus)
  and stops animating.
- **Contents arrive after the shape.** Header, then phases left to right, then tasks fade and
  rise in with a short stagger once the view has nearly reached full size, so the zoom stays
  smooth.
- **Direct links** (`/projects/:id` loaded from a bookmark) open with the view fading/scaling
  in, since there's no bar on screen to zoom from yet.

#### Layout

The view fills the whole window under the app header, full width and from the header's
bottom edge to the window's bottom edge, so the phases canvas uses all the space there is (§5.3). Inside:

- **Header** (project colour): name, status, dates, owner, overall progress (bar + "64%"),
  pinned/conflict badges, phase-escalation summary, and actions (Edit,
  Archive, Close).
- **Phase canvas** (the main area, most of the space): the project's **tasks are overlaid on
  the project, grouped within their phase**:
  - A slim date ruler across the top spans the project's dates, so the panel reads as the
    project bar "opened up".
  - Each phase is a column positioned under its dates on the ruler (with a sensible minimum
    width, e.g. 280 px, and horizontal scrolling when phases are many or short). Overlapping
    phases stack into lanes.
  - Phase column header: name, dates, progress bar and percentage, escalation indicator,
    and a lock with "Waiting on …" when blocked. Phase dependency arrows connect columns.
  - The column body is the phase's checklist: task cards with a checkbox, title,
    owner avatar and due status, an inline "Add task" at the bottom, and drag to reorder
    or move tasks between phases.
- **Inspector** (right side, collapsible): Details, Members, Subscribers, Project
  dependencies and Activity as tabs, so secondary information is a click away without
  crowding the phase canvas.

#### Drilling further: tasks

Opening a task repeats the same pattern one level deeper: the task card zooms into a task
detail sheet inside the panel, and the phase canvas behind it defocuses. Closing reverses it.
When the window is too narrow to sit the panel beside a usable canvas (under 900 px), the
sheet covers the whole view instead.

#### Behaviour

- The view is a non-modal dialog (`role="dialog"`): focus moves into it, and Esc closes the
  innermost level first (task → project). It isn't modal, because the search box in the header
  above it stays usable while it's open (§5.3) — focus isn't trapped and clicks outside it
  aren't blocked.
- The URL reflects the focus state (`/projects/:id`, `/projects/:id/tasks/:taskId`), so
  Back/Forward and links work. The roadmap is rendered underneath these routes rather than
  being a separate page.
- Data in the panel and in the roadmap is the same cache, so changes made inside the panel
  (dates, progress) are already reflected on the bar it closes back into.
- **Tablet/mobile:** the view is full-screen at every width. **Mobile:** it could slide up as
  a read-only sheet (no zoom) per §9 Phase 6.

#### Performance

- The roadmap's own animations and live drag previews are paused while the view is open; the
  zoom transition itself is the only heavy animation.
- If a device can't hold 60 fps during the transition (measured on first use, or when the
  OS asks to reduce transparency), fall back to a light cross-fade instead of the zoom. The
  measurement only runs on the first zoom that actually plays (a visit that opens as a
  cross-fade has nothing to protect, and page load stalls aren't the transition's fault), and
  it needs repeated dropped frames — a single first-rasterisation hiccup must not switch the
  zoom off for the session.

---

## 6. Backend API

### 6.1 REST Endpoints

```
AUTH
  POST   /api/auth/local/register      → accept an invitation (token + password)
  POST   /api/auth/local/login         → rate-limited
  POST   /api/auth/logout              → deletes the server-side session
  GET    /api/auth/entra/authorize     → 302 to Microsoft (sets state/nonce/PKCE cookie)
  GET    /api/auth/entra/callback      ← Microsoft OIDC callback (response_mode=query)
  POST   /api/auth/entra/link          → link Entra identity to the signed-in local account
  GET    /api/auth/me                  → current user info, incl. notification settings and whether
                                         mail is configured (`mailConfigured`)
  POST   /api/auth/me/password         → change one's own password (signed-in; Phase 6.10)
  POST   /api/auth/password-reset      → "Forgot password?": emails a reset link (Phase 6.10)
  POST   /api/auth/password-reset/:token → redeem a reset link with a new password (Phase 6.10)

INVITATIONS (system admin)
  GET    /api/invitations
  POST   /api/invitations               → create (and email the link when mail is on; Phase 6.10)
  POST   /api/invitations/:id/resend    → new token + email again (invalidates the old link; Phase 6.10)
  DELETE /api/invitations/:id

PROJECTS
  GET    /api/projects                    → list (with query filters)
  GET    /api/projects/:id                → project detail (incl. tasks, deps)
  POST   /api/projects                    → create
  PATCH  /api/projects/:id                → update
  DELETE /api/projects/:id                → archive/delete
  POST   /api/projects/:id/move/preview   → dry run: returns changes + conflicts, writes nothing
  POST   /api/projects/:id/move           → apply move + auto-shift in one transaction
                                            (rejected with 409 if the preview's conflicts remain)

DEPENDENCIES
  POST   /api/projects/:id/dependencies   → add
  DELETE /api/projects/:id/dependencies/:depId

TASK PHASES
  GET    /api/projects/:projectId/phases      → phases in order, with dates, tasks, progress
                                                (done/total and %), blocked state and dependencies
  POST   /api/projects/:projectId/phases      → name; its dates default to the working day after
                                                the previous phase ends
  PATCH  /api/phases/:id                      → rename, describe
  POST   /api/projects/:projectId/phases/reorder → reorder: the full ordered list of phase ids
                                                ({phaseIds})
  POST   /api/projects/:projectId/phases/schedule/preview
                                              → the Schedule calendar's dry run: phases and
                                                projects that would shift
  POST   /api/projects/:projectId/phases/schedule
                                              → apply the pinned project and phase dates as one
                                                undo batch
  POST   /api/phases/:id/move/preview         → shift a phase by N working days (its dates and
                                                its tasks' reminders): returns other phases that
                                                would shift (and whether the project must extend)
  POST   /api/phases/:id/move                 → apply in one transaction, with an undo batch
  DELETE /api/phases/:id?moveTasksTo=:phaseId → refused while it has tasks, unless moving them
  POST   /api/phases/:id/dependencies         → add a predecessor phase (same project, no cycles);
                                                may shift phases (returns changes + undo batch)
  DELETE /api/phases/:id/dependencies/:depId

TASKS
  GET    /api/projects/:projectId/tasks
  POST   /api/projects/:projectId/tasks       → phaseId required
  PATCH  /api/tasks/:id                       → fields, status, owner, reminder and pin; phaseId /
                                                orderIndex move it; can't leave To do while blocked
  DELETE /api/tasks/:id
  GET    /api/tasks/pinned                   → the signed-in user's pinned tasks
  GET    /api/tasks?projectId=&ownerId=      → cross-project task list

TEAM
  GET    /api/users
  POST   /api/users
  POST   /api/users/:id/password-reset  → admin emails the user a reset link, or hands back one
                                          to pass on when mail is off (Phase 6.10)
  GET    /api/projects/:id/members
  POST   /api/projects/:id/members
  DELETE /api/projects/:id/members/:userId

SEARCH AND TAGS
  GET    /api/search?q=&scope=&owners=&tags=&projects=&phases=&kinds=
                                           → the Search HUD (Phases 4, 4.9, 6.12). Results are
                                             { tasks, members, tags, projects, phases }, at most 8 of
                                             each, prefix matches first, limited to what the signed-in
                                             user can access.
                                             scope=roadmap: roadmap tasks, projects, phases and the tags
                                             in use on them, plus members found by name.
                                             scope=board: only the user's own personal-board tasks and
                                             the tags on them; no projects, phases or members.
                                             scope=backlog: only the shared backlog's tasks, the tags
                                             on them and members found by name.
                                             owners=1,2 / tags=3,4 / projects=5 / phases=6: the search
                                             bar's filter chips (Phase 6.12). They narrow only the task
                                             results — any id within a list, the lists combining with
                                             and — and never what a view shows; the picker groups stay
                                             unfiltered so more chips can be added. An empty q with any
                                             of them lists the matching tasks. The board ignores owners,
                                             projects and phases; the backlog ignores projects and
                                             phases. Without a scope all three areas are searched.
                                             kinds=tags,members,…: return only those kinds (the @ & % !
                                             prefixes send members, tags, projects and tasks);
                                             an empty q then lists the first of
                                             each kind asked for. Unknown kinds are ignored.
  GET    /api/tags/:id/tasks              → the roadmap tasks carrying a tag, in projects the user can
                                             see, grouped by project on the client (never personal
                                             board tasks)
  GET    /api/tags                        → all tags
  PUT    /api/tasks/:id/tags              → set a task's tags ({tagIds})

SUBSCRIBERS
  GET    /api/projects/:id/subscribers          → list project subscribers
  POST   /api/projects/:id/subscribers          → add subscriber (with role)
  DELETE /api/projects/:id/subscribers/:userId  → remove subscriber
  GET    /api/tasks/:taskId/subscribers         → list task subscribers (inherited + overrides)
  POST   /api/tasks/:taskId/subscribers         → add task-level subscriber override
  DELETE /api/tasks/:taskId/subscribers/:userId → remove task-level subscriber override

NOTIFICATIONS
  GET    /api/notifications               → current user's notifications
  PATCH  /api/notifications/:id           → mark read

MAIL
  POST   /api/mail/test                   → system admin only (Phase 6.23): sends a short test
                                            email to the admin's own address and reports whether
                                            it went out; refused while mail is off

AUDIT / UNDO
  GET    /api/audit?entityType=&entityId=
  POST   /api/audit/batches/:batchId/undo → revert one action (incl. its auto-shifts)
```

All request bodies are validated with schemas from `packages/shared` (e.g. Zod), so
the frontend and backend agree on shapes.

### 6.2 Auto-Shift Algorithm

Lives in `packages/shared/src/scheduler.ts`. It is a pure function: it never mutates
its inputs, so the frontend can call it on every drag frame for a live preview and
the backend can call it again as the source of truth.

```typescript
type ISODate = string; // "YYYY-MM-DD" — compares correctly as a string

interface ScheduledProject { id: ProjectId; startDate: ISODate; endDate: ISODate; isPinned: boolean }
interface Dependency { sourceProjectId: ProjectId; targetProjectId: ProjectId;
                       type: "FS" | "SS" | "FF"; lagDays: number }
interface DateChange { oldStart: ISODate; oldEnd: ISODate; newStart: ISODate; newEnd: ISODate }
interface Conflict { projectId: ProjectId; requiredStart: ISODate }

/**
 * `projects` must already contain the moved project's new dates.
 * Dependents are only ever pushed later, never pulled earlier.
 */
export function autoShift(
  movedId: ProjectId,
  projects: ReadonlyMap<ProjectId, ScheduledProject>,
  dependencies: readonly Dependency[],
  cal: WorkingCalendar,
): { changes: Map<ProjectId, DateChange>; conflicts: Conflict[] } {
  const outgoing = groupBy(dependencies, d => d.sourceProjectId);
  const incoming = groupBy(dependencies, d => d.targetProjectId);

  // 1. Everything downstream of the moved project.
  const affected = new Set<ProjectId>();
  const stack = [movedId];
  while (stack.length > 0) {
    for (const d of outgoing.get(stack.pop()!) ?? []) {
      if (!affected.has(d.targetProjectId)) {
        affected.add(d.targetProjectId);
        stack.push(d.targetProjectId);
      }
    }
  }

  // 2. Topological order of the affected subgraph (Kahn's algorithm), so a project
  //    is processed only after every affected predecessor has its final dates.
  const inDegree = new Map<ProjectId, number>();
  for (const id of affected) {
    inDegree.set(id, (incoming.get(id) ?? []).filter(d => affected.has(d.sourceProjectId)).length);
  }
  const ready = [...affected].filter(id => inDegree.get(id) === 0);

  // Working copy of dates; inputs are never mutated.
  const dates = new Map([...projects].map(([id, p]) => [id, { start: p.startDate, end: p.endDate }]));
  const changes = new Map<ProjectId, DateChange>();
  const conflicts: Conflict[] = [];
  let processed = 0;

  while (ready.length > 0) {
    const id = ready.shift()!;
    processed++;
    const p = projects.get(id)!;
    const duration = cal.workingDaysBetween(p.startDate, p.endDate);

    // 3. Earliest start satisfying *all* incoming constraints; never earlier than today's start.
    let earliestStart = p.startDate;
    for (const d of incoming.get(id) ?? []) {
      const pred = dates.get(d.sourceProjectId)!;
      // FS is already met by any start after pred.end + lag, weekend days included.
      if (d.type === "FS" && p.startDate > cal.addWorkingDays(pred.end, d.lagDays)) continue;
      const required =
        d.type === "FS" ? cal.addWorkingDays(pred.end, 1 + d.lagDays)
      : d.type === "SS" ? cal.addWorkingDays(pred.start, d.lagDays)
      : /* FF: end >= pred.end + lag */ cal.addWorkingDays(pred.end, d.lagDays - duration);
      if (required > earliestStart) earliestStart = required;
    }

    if (earliestStart > p.startDate) {
      if (p.isPinned) {
        // 4. Pinned projects don't move; report instead.
        conflicts.push({ projectId: id, requiredStart: earliestStart });
      } else {
        const newEnd = cal.addWorkingDays(earliestStart, duration);
        dates.set(id, { start: earliestStart, end: newEnd });
        changes.set(id, { oldStart: p.startDate, oldEnd: p.endDate, newStart: earliestStart, newEnd });
      }
    }

    for (const d of outgoing.get(id) ?? []) {
      const next = d.targetProjectId;
      inDegree.set(next, inDegree.get(next)! - 1);
      if (inDegree.get(next) === 0) ready.push(next);
    }
  }

  // Cycles are rejected when dependencies are created, so this is an invariant check.
  if (processed !== affected.size) throw new Error("Dependency cycle detected");

  return { changes, conflicts };
}
```

The whole move (the user's change plus every shifted project) is written in one
Postgres transaction and one `audit_log` batch, so a single undo reverts it. Required
unit tests: diamond dependencies (A→C, B→C), each dependency type, lag/lead, moving
earlier (no pull-back), pinned conflicts, and 100+ project performance.

---

## 7. Authentication

### 7.1 Sessions

- After any successful sign-in, the server creates a row in `sessions` and sets an
  **opaque random session ID** in a cookie: `HttpOnly; Secure; SameSite=Lax; Path=/`.
  - `Lax`, not `Strict`: the Entra callback is a cross-site navigation, and a `Strict`
    cookie would not be sent on it or on the redirect that follows, leaving the user
    looking signed out until they refresh. `Lax` still blocks cross-site POSTs.
- Sliding expiry of 7 days, absolute cap of 30 days. Logout deletes the row, so it
  takes effect immediately; admins can revoke all of a user's sessions.
- Permissions are read from the database on each request, so role changes apply instantly.
- State-changing requests must be JSON (`Content-Type: application/json`) and pass an
  `Origin` check, as defence-in-depth against CSRF.

### 7.2 Local Accounts

- **Invite-only**: a system admin creates an invitation; the invitee sets their
  password via the invitation link. The very first user is created by a one-time
  bootstrap (`INITIAL_ADMIN_EMAIL` env var) and becomes a system admin.
- Passwords hashed with bcrypt (cost 12); minimum length 12, checked against a
  common-password list.
- Login is **rate-limited** per IP and per account (e.g. `@fastify/rate-limit`, with
  backoff after repeated failures). Error messages don't reveal whether an email exists.

### 7.3 Microsoft Entra SSO

- Register the app in Entra as an OpenID Connect client (single tenant by default;
  allowed tenants are configured explicitly if multi-tenant is enabled).
- Flow (authorization code + PKCE):
  1. User clicks "Sign in with Microsoft" → `GET /api/auth/entra/authorize` stores
     `state`, `nonce` and the PKCE verifier in a short-lived signed cookie and redirects
     to `https://login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize`.
  2. Microsoft redirects back with `code` to `GET /api/auth/entra/callback`.
  3. Verify `state`, exchange the code, validate the ID token (signature, issuer,
     audience, `nonce`, and that `tid` is an allowed tenant).
  4. Look up `user_identities` by **(`tid`, `oid`)** — the immutable Entra identifiers.
     **Never match accounts by email**: the email claim can be changed and is not
     guaranteed to be verified, so matching on it would allow account takeover.
  5. If an identity row exists → sign in that user.
  6. If not, and there is a pending invitation for the token's email → create the
     user and identity, mark the invitation accepted. Otherwise → reject ("ask an admin
     to invite you").
  7. An existing local user links Entra explicitly: while signed in locally, they start
     the flow from Settings, which calls `POST /api/auth/entra/link` after the callback.
  8. Create a server-side session (7.1).

### 7.4 Auth Middleware

```
Request → Read session cookie
         → Look up unexpired session + active user (else 401)
         → Refresh last_seen_at / sliding expiry
         → Attach user to request context
         → Check permissions (system role, then project role — see §4.1 Access rules)
         → Proceed or 403
```

---

## 8. Project Structure

npm workspaces monorepo with three packages: `packages/shared`, `frontend`, `backend`.

```
powerscape/
├── packages/
│   └── shared/                  # Used by both frontend and backend
│       ├── src/
│       │   ├── types/           # Project, Task, Subscriber, API DTOs
│       │   ├── schemas/         # Zod request/response schemas
│       │   ├── scheduler.ts     # Auto-shift engine (pure, see §6.2)
│       │   ├── calendar.ts      # Working-day arithmetic
│       │   ├── subscribers.ts  # Inheritance resolution (project → task)
│       │   ├── phases.ts        # Phase progress, blocked state, phase-level scheduling
│       │   └── eisenhower.ts    # Due status
│       └── package.json
│
├── frontend/                    # React + TypeScript app
│   ├── src/
│   │   ├── components/          # Reusable UI
│   │   │   ├── timeline/        # TimelineView, ProjectBar, DependencyChain
│   │   │   ├── projects/        # ProjectFocusOverlay, FocusPanel, FocusBackdrop, Inspector
│   │   │   ├── tasks/           # TaskCard, TaskList
│   │   │   ├── phases/          # ProjectPhases, ProjectPhase, PhaseDependencies, TaskRow
│   │   │   ├── subscribers/    # SubscribersPanel, ProjectSubscribers,
│   │   │   │   │               #   TaskSubscribers, SubscriberBadge
│   │   │   ├── auth/            # LoginForm, SSOButton
│   │   │   └── shared/          # Modal, Tooltip, Avatar, Badge
│   │   ├── hooks/               # Custom React hooks
│   │   │   ├── useTimeline.ts
│   │   │   ├── useAutoShift.ts  # Live drag preview via shared scheduler
│   │   │   └── useAuth.ts
│   │   ├── stores/              # Zustand — UI state only (no server data)
│   │   │   └── uiStore.ts       # Zoom, selection, drag state, open panels
│   │   ├── queries/             # TanStack Query hooks (all server data)
│   │   │   ├── useProjects.ts
│   │   │   ├── useTasks.ts
│   │   │   ├── useSubscribers.ts
│   │   │   ├── useNotifications.ts
│   │   │   └── useAuth.ts
│   │   ├── api/                 # API client
│   │   │   ├── client.ts
│   │   │   └── endpoints.ts
│   │   ├── lib/
│   │   │   └── animations.ts
│   │   ├── styles/              # Tailwind config, global CSS
│   │   └── App.tsx
│   ├── tests/                   # Component tests (colocated *.test.tsx also fine)
│   ├── vite.config.ts           # Dev proxy: /api → backend
│   ├── tailwind.config.ts
│   └── package.json
│
├── backend/                     # Node.js / Fastify server
│   ├── src/
│   │   ├── routes/              # Route handlers
│   │   │   ├── auth.ts
│   │   │   ├── projects.ts
│   │   │   ├── tasks.ts
│   │   │   ├── team.ts
│   │   │   └── notifications.ts
│   │   ├── middleware/          # Auth, validation, error handling
│   │   │   ├── auth.ts
│   │   │   └── errorHandler.ts
│   │   ├── services/            # Business logic
│   │   │   ├── moveService.ts   # Calls shared scheduler, writes in one transaction
│   │   │   ├── authService.ts
│   │   │   ├── notificationService.ts
│   │   │   ├── reminderJob.ts   # Due, overdue and phase-overdue notifications
│   │   │   └── projectService.ts
│   │   ├── db/                  # Database layer
│   │   │   ├── postgres.ts      # Pool, type parsing, migration runner, transactions, job locks
│   │   │   └── migrations/      # Numbered SQL migrations (001_init.sql is the 1.0 schema)
│   │   └── server.ts            # Also serves frontend/dist in production
│   ├── tests/                   # Unit + integration tests
│   ├── package.json
│   └── tsconfig.json
│
├── e2e/                         # Playwright tests against the Docker image
│
├── docs/
│   ├── PROJECT_PLAN.md          # This file
│   ├── PROJECT_PLAN_ARCHIVE.md  # Completed phases of §9, in full
│   └── API_SPEC.md              # Detailed API documentation
│
├── Dockerfile                   # Single multi-stage image (§3.3)
├── docker-compose.yml
├── docker-compose.prod.yml      # Production overrides (resource limits, log rotation)
├── package.json                 # Workspace root
├── package-lock.json            # Committed
├── tsconfig.base.json
└── README.md
```

---

## 9. Development Phases

Tests are written alongside each feature, not saved for the end: every phase's
deliverable includes passing unit/integration tests for what it adds, and CI runs
them (plus a Docker build) on every push from Phase 1.

The scope grew to include subscribers, notifications, undo, project phases with dependencies,
a personal Kanban board and task tags. Phases carry no week ranges, so there is no
fixed schedule.

### Phase 1: Foundation

- [x] Scaffold npm workspaces monorepo (`packages/shared`, `frontend`, `backend`), commit lockfile
- [ ] CI pipeline: typecheck, lint, test, Docker build *(the workflow runs typecheck, lint
      (`eslint.config.js`: typescript-eslint recommended + react-hooks, `npm run lint`), tests on
      PGlite and a real Postgres service, the build and a Compose smoke test; every step passes
      locally (2026-11-12). Still to confirm: a run on the remote's CI. The remote is a self-hosted
      git server, not GitHub. ESLint needs a root `typescript@~6.0` until typescript-eslint
      supports TypeScript 7; the workspaces still compile with 7.0.2)*
- [x] Single-image Dockerfile + docker-compose.yml; `docker compose up` works from day one *(the healthcheck probes `127.0.0.1`, so `docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build --wait` reports both services healthy and `/api/health` returns ok, checked 2026-11-12)*
- [x] Database connection, migration runner, initial schema
- [x] Server-side sessions, auth middleware, rate-limited local login
- [x] Admin bootstrap + invitation flow
- [x] Basic project CRUD API with access rules
- [x] Scaffold React app with Tailwind + Radix UI; Vite dev proxy
- [x] Sidebar + navigation shell
- [x] Tests: auth, sessions, access rules, project CRUD

**Deliverable**: An admin can invite users; users can sign in and create/read/update/delete projects, running from the Docker image.

### Completed phases

Phases 2 to 6.24 are built, with every item ticked. Their full criteria, tests, deliverables and
the decisions recorded while building them are in
[PROJECT_PLAN_ARCHIVE.md](PROJECT_PLAN_ARCHIVE.md), under the same `### Phase N` headings. Read a
phase there only when its detail is needed; the feature sections (§2 to §8) describe the app as
built. A phase that is finished moves there in full and leaves a line here. Phase numbers in this
list are taken, so a new intermediate phase uses the next free decimal.

- Phase 2: Timeline & Dependencies
- Phase 3: Tasks, Project Phases & Subscribers
- Phase 3.5: Project moves, move lock and roadmap phase blocks
- Phase 3.6: Draggable phase dependency chains
- Phase 3.7: Due status, pinned tasks and the floating dock
- Phase 3.8: Sub-tasks, single owner and task card refinements
- Phase 4: Personal Board, Tags & Search
- Phase 4.5: Task reminders and dated phases
- Phase 4.6: Unified schedule calendar
- Phase 4.7: Reopening a sub-task reopens its Done task
- Phase 4.8: Whole-chain phase unlocking
- Phase 4.9: Search bar improvements
- Phase 4.11: Roadmap phase rows
- Phase 4.12: A Roadmap target, the pinned group and the pin button
- Phase 4.13: Task panel, titlebar and pinning refinements
- Phase 6: Polish & Animations
- Phase 6.4: Shared backlog
- Phase 6.45: Reordering sub-tasks
- Phase 6.5: Postgres
- Phase 6.55: Due, overdue and assignment notifications
- Phase 6.6: Horizontal and vertical phase layouts
- Phase 6.7: Linked sub-tasks: links between tasks
- Phase 6.8: The Archived page
- Phase 6.9: The Profile page and the accent colour
- Phase 6.10: Email delivery: invitations and password reset
- Phase 6.11: Visible horizontal scrollbars and a half-year zoom
- Phase 6.12: Search bar filters stay in the search bar
- Phase 6.13: Email notifications
- Phase 6.14: Dragging tasks into and out of sub-tasks
- Phase 6.15: Activity logs for tasks and projects
- Phase 6.16: MCP server and personal API keys
- Phase 6.17: Task comments and mentions
- Phase 6.18: Sub-task comments on the parent and task references
- Phase 6.19: Working weekends
- Phase 6.20: Live updates for every viewer
- Phase 6.21: The newest comment on the expanded card
- Phase 6.22: Version label, rich text spacing, five-line expanded descriptions and a collapsing
  search box
- Phase 6.23: OAuth sign-in for the mail server
- Phase 6.24: Email changes, admin-only Settings and notification preferences

### Phase 6.25: Automated backups and page titles (short, between Phases 6.24 and 7)

The app takes its own backups on a schedule: a zipped database dump and a separately zipped copy
of the attachments, written to a backup volume and pruned to the newest N runs. Admins can see the
backups and start one from Settings. Restoring stays a manual `pg_restore` and unzip. The
browser tab's title also shows where the user is in the app.

- [x] Configuration: backups are set in the environment and passed through both Compose files:
      `BACKUPS_ENABLED` (default `false`, so existing deployments change nothing until they opt
      in), `BACKUP_KEEP_N_VERSIONS` (default 7, at least 1), `BACKUP_SCHEDULE` (a five-field cron
      expression, default `0 2 * * *`, in the container's time zone, which is UTC unless `TZ` is
      set) and `BACKUP_DIR` (default `/app/backups`). An invalid count or schedule stops the app at
      startup with a message saying why, the same way a half-set mail configuration does. With
      backups off, the other three values are not checked
- [x] Backup volume: `docker-compose.yml` mounts a named `app-backups` volume at `/app/backups`,
      owned by the non-root app user, and `docker-compose.prod.yml` keeps it. The production image
      adds the Postgres client (`pg_dump`) at the same major version as the Compose Postgres
      (18), so a dump never comes from an older client than the server
- [x] Backup run: each run takes one UTC timestamp and writes two files to `BACKUP_DIR`:
      `powerscape-db-<timestamp>.zip`, which holds a custom-format `pg_dump` of `DATABASE_URL`
      (`powerscape.dump`, restorable with `pg_restore`), and `powerscape-attachments-<timestamp>.zip`,
      which holds the uploaded attachment files from `STORAGE_DIR` with their paths kept. An empty
      attachments folder still produces an empty archive, so every run is a pair. Files are written
      under a temporary name and renamed when complete, so a crashed or failed run never leaves a
      file that looks like a finished backup. A failed run deletes its partial files and keeps
      every earlier backup
- [x] Scheduling: the job runs inside the app server. With several replicas, one instance runs
      each scheduled backup (a Postgres advisory lock, like the reminder job), and a run that starts
      while another is still going is skipped and logged, not queued. The replicas must share
      the backup volume, as they already share the attachments volume
- [x] Retention: after a successful run, the newest `BACKUP_KEEP_N_VERSIONS` runs are kept and older
      pairs are deleted together (the database zip and the attachments zip with the same
      timestamp). Pruning only touches files that match the backup naming pattern, so other files
      in the volume are left alone. A failed run prunes nothing
- [x] Backups in Settings: the admin-only Settings page gets a Backups section showing whether
      backups are enabled, the schedule, the number kept, the next scheduled run, the last run's
      result (time, duration and, on failure, the error), and the kept backups newest first with
      the size of each file. A "Back up now" button starts a run (refused while one is running,
      and also available while scheduled backups are off, as long as the backup volume is
      writable). The new run counts toward retention. The section only reads the backup volume:
      it does not offer restoring, downloading or deleting backups. The endpoints refuse
      members. Default: a failed run is shown in the section and the server log, and sends no
      email or notification
- [x] Restore documentation: the README explains how to restore from a pair (unzip, `pg_restore
      --clean --if-exists` into the database, unzip the attachments into the `app-images` volume),
      and the Phase 7 backup/restore drill uses these files
- [x] Page titles: the browser tab title shows the user's location, most specific first, joined
      by ` < ` and ending in ` – Powerscape` (an en dash). A page alone is `Roadmap – Powerscape`,
      `My board – Powerscape`, `Shared Backlog – Powerscape`, `Team – Powerscape`, `Archived –
      Powerscape`, `Settings – Powerscape` or `Profile – Powerscape`, using the sidebar's labels.
      A project's focus view is `Project Y < Roadmap – Powerscape`. An open task sheet puts the
      task first and names the view it was opened from: `Task X < Project Y – Powerscape` in a
      project, `Task Z < My board – Powerscape` on My board and `Task Z < Shared Backlog –
      Powerscape` on the backlog. A sub-task's sheet is `Sub-task < Task X < Project Y –
      Powerscape`. The sign-in, forgot-password, reset, invitation and email-confirmation pages
      have their own titles (`Sign in – Powerscape` and so on). The title follows renames
      (including live updates from other viewers) and changes as soon as a sheet opens or closes.
      Until the project or task has loaded, or when it is not found or not visible to the user,
      the title shows only the part above it, so no ID or stale name appears. Names are shown in
      full, and the browser shortens them. `index.html` keeps `Powerscape` as the title before the
      app loads. One hook sets the title from the current route and open sheet, so a new page gets
      its title in one place
- [ ] Tests: the config is parsed with its defaults, and an invalid count or cron expression
      stops startup, but only while backups are on; a run writes a database zip whose dump
      `pg_restore --list` accepts and an attachments zip holding every stored file, both with the
      same timestamp; an empty attachments folder still makes an archive; a failing `pg_dump`
      leaves no partial file and deletes no earlier backup; retention keeps the newest N pairs,
      deletes older pairs together and ignores unrelated files; two instances starting together
      run one backup; a run is skipped while another is in progress; the Settings section lists
      backups and the last result, "Back up now" works and is refused during a run, and members
      are refused by the endpoints and never see the section; with backups off no scheduled run
      happens; each sidebar page and auth page sets its title; a project's focus view and a task
      sheet opened from a project, My board and the backlog give the expected chain, as does a
      sub-task's sheet; renaming the task or project updates the title; closing a sheet restores
      the view's title; a loading, missing or inaccessible task or project shows no ID or stale
      name

**Decisions (2026-11-18).** Agreed with the user: backups run daily at 02:00 by default, set by a
`BACKUP_SCHEDULE` cron variable. The job runs inside the app, not in a separate Compose service.
Admins get status and a "Back up now" button in Settings, but no in-app restore. A run's two zips
share one timestamp, and `BACKUP_KEEP_N_VERSIONS` counts runs, not files. Chosen on the user's
behalf: backups are off by default, the backup folder is `/app/backups` on an `app-backups`
volume, and failures are reported only in Settings and the log. Page titles: asked for by the
user in the form `Task X < Project Y – Powerscape`. Chosen on the user's behalf: pages use the
sidebar's labels (so `My board`, not `My Board`), a task's title names the view it was opened from
rather than always its project, a sub-task adds its parent task, and names are never truncated by
the app. This plan has no §14 Decisions section, so the entry is recorded here.

**Deliverable**: Setting `BACKUPS_ENABLED=true` in Compose gives a daily zipped database dump and
a separately zipped attachments archive on a backup volume, kept to the newest
`BACKUP_KEEP_N_VERSIONS` runs, and admins can see the backups and start one from Settings. The
browser tab's title names the open task, project or page, such as `Task X < Project Y – Powerscape`.

### Phase 6.26: Project tags, roadmap members and workspace roles (short, between Phases 6.25 and 7)

Projects get their own tags, separate from task tags, and take their colour from their primary
tag. The roadmap gains a filter bar of project tag and member chips, built from the Kanban filter
components, whose chips filter the roadmap and can be dragged onto a project to tag it or add a
member. A new Workspace Admin role can read and modify every project, and the existing admin role
becomes Global Admin.

- [x] Project tags: a tag list of their own (`project_tags`: name unique regardless of case,
      colour, creator), separate from task tags, so a project tag never appears on a task, in the
      Kanban filters or in a task's Tags picker, and a task tag never appears on a project. The
      same name may exist in both lists. A project carries any number of project tags
      (`project_tag_links`: project, tag, when added). Anyone can add a project tag; changing or
      deleting one is for its creator or an admin, as for task tags. Deleting a tag removes it
      from every project
- [x] Managing project tags: the Profile page's tag list gains a "Project tags" section next to
      the existing one (renamed "Task tags"), using the same `TagsSection` rows, `TagChip` and
      swatch picker
- [x] Primary tag: a project's first tag becomes its primary tag, stored as
      `projects.primary_tag_id`. The project's tag picker can mark another of its tags as
      primary; the primary tag is marked with the same crown icon the members list uses for
      "Make owner". Removing or deleting the primary tag promotes the project's earliest-added
      remaining tag; a project with no tags has no primary tag
- [x] Colour from the primary tag: a project is drawn in its primary tag's colour wherever its
      colour shows today (the roadmap bar and its phase sub-bars, the label's colour dot, the
      dependency chains, the focus view's zoom, header band and tinted surface, and the done
      confetti). Recolouring a tag recolours its projects live for every viewer. A project with
      no primary tag is drawn in a neutral grey with a dotted outline on its bar and label dot,
      and its focus view uses the neutral grey header
- [x] The per-project colour goes: the colour picker leaves the create-project dialog and the
      project details, and a new migration drops `projects.color_tag`. Existing projects become
      neutral until tagged (chosen on the user's behalf; no colour is carried over into a tag)
- [x] Roadmap filter bar: a bar to the right of the zoom pill in the roadmap's header band, made
      from the `KanbanFilters` chip sections (overflow button, selected backdrop, add buttons from
      `FilterAdders`), with a "Project tags" section and a "Members" section. It has no
      Completion toggle. It stays in the header band (`border-b border-zinc-800`) and stays
      visible while the roadmap scrolls. The Kanban views' filter bars are unchanged
- [x] Filtering the roadmap: selected chips hide projects that don't match, with the same
      matching as the Kanban filters (any selected tag within Project tags; any selected member,
      owner included, within Members; both sections must match when both are set). Dependency
      arrows to hidden projects are hidden; filtering never changes dates or the auto-shift
      engine. "Expand all" and keyboard navigation act on the shown projects only. Selections
      persist for the session, like the Kanban filters
- [x] Dragging a project tag onto a project: dropping a Project tags chip on a project's label or
      bar adds the tag (becoming primary if the project had none); dropping a tag it already has
      does nothing. Needs the project `admin` role (as do all changes to a project's tags: the API,
      the focus view picker and the roadmap); for anyone else the drop target never highlights.
      Dragging a chip never starts a project move, and move lock has no effect on it
- [x] Dragging a member onto a project: dropping a Members chip on a project's label or bar adds
      that user as a project member with the `editor` role; dropping a current member, or the
      owner, does nothing and keeps their role. Needs project `admin`; the owner is unchanged
- [x] Roadmap label: an expanded project's label shows its tags on a line under the members
      (primary first with a crown, two shown, the rest behind a "+n" button that lists every tag;
      "No tags" when empty). Project admins get an x on each tag chip and on each member chip
      (not the owner) to remove it. With
      remove buttons a label shows two member chips, not six, so nothing is cut off; the rest sit
      behind a "+n" button, like the filters' overflow, that opens a list of every member with the
      same remove buttons. The expanded summary is three lines tall
- [x] Removing a member who owns tasks: from the roadmap label or the focus view's Members card,
      removing a member who owns tasks in the project (sub-tasks included) opens a prompt. Roadmap
      tasks always have an owner, so there is no unassigned state: the choice is to reassign their
      tasks to another member of the project (a picker, the project owner by default) or to leave
      them assigned to the member being removed. Reassigning goes through the normal task update,
      so each new owner is notified and the change is logged. A member with no tasks is removed
      without a prompt. `DELETE /api/projects/:id/members/:userId?reassignTo=<userId>` does it in
      one transaction; the target must be another member or the owner, and without `reassignTo`
      tasks stay as they are
- [x] Keyboard fallback in the focus view: the project's details gain a Project tags picker (add,
      remove, mark primary), and the existing members section stays the way to add, remove or
      change the role of a member, so nothing needs a drag
- [x] API, live updates and history: `GET/POST/PATCH/DELETE /api/project-tags`,
      `PUT /api/projects/:id/tags` (`{tagIds, primaryTagId}`); the project list and project DTOs
      carry `tagIds` and `primaryTagId` and drop `colorTag`. Tag and member changes reach other
      viewers through live updates and are written to the project's activity log. The MCP
      project tools return a project's tags and can set them, and no longer take a colour
- [x] Workspace Admin role: a third system role, `workspace_admin`, between Global Admin and
      Member (a new migration widens the `system_role` CHECK on `users` and `invitations`). A
      Workspace Admin can read and modify every project as if they were its project `admin`
      (edit, phases, tasks, members, subscribers, project dependencies, archive and delete),
      without being added to `project_members`; their `myRole` on every project is `admin`.
      Everywhere a Global Admin sees all projects (the roadmap, the Archived page, Team Overview,
      search, the MCP tools), a Workspace Admin does too. They can also change or delete any task
      or project tag. They get no Settings page, invitations, team management, mail, backups or
      SSO configuration, and are not subscribed to or notified about projects they aren't part of
- [x] Admins are always project admins: a Global or Workspace Admin's project membership is
      never below `admin`. Adding one to a project (the members form, a dropped member chip, the
      API or MCP) stores `admin` whatever role was asked for; the Members card shows their role
      locked to Admin and the form's role picker locks to Admin once one is chosen; the member
      list carries each member's `systemRole`. Promoting a user to either admin role raises any
      lower membership they already hold, and a new migration (`017_admin_project_roles.sql`)
      raises existing ones
- [x] Global Admin: the existing `admin` system role is shown as "Global Admin" everywhere it is
      named (the team list's and invitation form's role pickers, the invitation sign-up page, the
      user guide), and its stored value becomes `global_admin`. The same migration that adds
      `workspace_admin` rewrites every `users` and `invitations` row from `admin` to
      `global_admin` and replaces both `system_role` CHECKs with (`global_admin`,
      `workspace_admin`, `member`), so an existing database keeps its admins and its pending admin
      invitations, and a fresh install gets the new values. The API, the MCP tools' user shape and
      every role check in the backend and frontend use `global_admin`; nothing accepts `admin` as a
      system role afterwards. Project roles keep the value and name `admin`: only the system role
      is renamed. Only a Global Admin can give or take the Workspace Admin or Global Admin role,
      and can invite someone as either; no one can change their own role, as today
- [x] Tests: project tags and task tags stay separate (name collision, neither appears in the
      other's picker or filters), primary tag set on first add, changed, and promoted on removal
      and on tag delete, projects drawn in the primary tag's colour and neutral with a dotted
      outline when untagged, the migration from a database with `color_tag` loads (added to the
      expected list in `backend/tests/postgres.test.ts`), roadmap filtering by tag, by member
      and by both, hidden projects' dependency arrows hidden, tag drop and member drop add once
      and are refused without the needed role, a chip drag never moves a project, the focus view
      picker can do everything the drags do, and live updates and activity entries for both; a
      Workspace Admin reads and edits a project they aren't a member of, manages its members and
      archives it, sees every project on the roadmap, Archived page, Team Overview and search, is
      refused Settings, invitations and role changes, and is invited and promoted by a Global
      Admin only; admins added as viewer or editor are stored as admin, promotion raises existing
      memberships, and the migration raises them on an existing database; a test rebuilds the
      previous schema with an `admin` user and a pending `admin` invitation, runs `migrate`, and
      checks both become `global_admin`, the user still reaches Settings and the invitation still
      signs up a Global Admin, and the CHECK refuses `admin`;
      "Global Admin" labels the system role while project roles still read "Admin"

Chosen with the user: the filter bar sits on the roadmap next to the zoom pill and both filters
and accepts drags; the first tag is primary and another can be chosen; untagged projects are
neutral with a dotted outline; a dropped member is added, not made owner. Chosen on the user's
behalf: the dropped member's role is `editor`; project tags are managed on the Profile page next to
task tags; the per-project colour and its column are dropped rather than kept as a fallback, so
existing projects lose their colour until tagged; project tags are not searchable from the search
bar in this phase. Roles: asked for by the user, a Workspace Admin who can read and modify all
projects, and the admin role renamed "Global Admin". Chosen on the user's behalf: a Workspace
Admin acts as project `admin` everywhere (so can also manage members, archive and delete) and can
moderate tags, but has none of the Global Admin's workspace settings; only a Global Admin assigns
system roles. Asked for by the user: the rename also changes the stored value to `global_admin`,
with a migration converting existing users and invitations. This plan has no §14
Decisions section, so the entry is recorded here.

**Deliverable**: Projects carry their own tags, separate from task tags, and are coloured by their
primary tag (neutral with a dotted outline when untagged). The roadmap has a filter bar of
project tag and member chips that filters the projects shown, and dragging a chip onto a project
tags it or adds the member. A Workspace Admin can read and modify every project, and the admin
role is shown as Global Admin.

### Phase 7: Launch Prep

- [ ] E2E tests (Playwright) against the Docker image
- [ ] Performance audit (Lighthouse; auto-shift benchmark with 100+ projects)
- [ ] Accessibility audit (axe-core, keyboard nav)
- [ ] Backup/restore drill (`pg_dump` / `pg_restore`, Phase 6.5)
- [x] Compose runs the whole stack: `docker-compose.yml` brings up the `app` service (built from the
      `Dockerfile`, published on 8080, `depends_on` Postgres healthy, `SESSION_SECRET` and
      `PUBLIC_URL` from the environment) alongside `postgres` on a named volume, so one
      `docker compose up` serves the app and its database; `docker-compose.prod.yml` layers on
      resource limits, log rotation, a required password and secret, and stops publishing Postgres
      outside the Compose network
- [ ] Tests: the Compose stack comes up from a clean checkout and `/api/health` reports a healthy
      database, the app exits with a clear message when `SESSION_SECRET` is missing or too short,
      and the prod override leaves Postgres unpublished
- [ ] Documentation (README, API docs, deployment guide, user guide)

**Deliverable**: Production-ready app with tests, docs, and a single `docker compose up` command that runs everything.

### Phase 8: Microsoft Entra SSO (post-launch)

- [ ] Register app in Entra (client ID, tenant ID, redirect URI)
- [ ] OIDC authorize + callback with PKCE, `state` and `nonce`
- [ ] Identity lookup by (`tid`, `oid`); invitation-gated first sign-in
- [ ] Explicit account linking from Settings
- [ ] SSO button on login page
- [ ] Tests: callback validation, rejected tenants, no email-based linking

**Deliverable**: Users can sign in via Microsoft Entra SSO.

---

## 10. Risk Register

| Risk | Impact | Likelihood | Mitigation |
|------|--------|------------|------------|
| Concurrent writes interleave (two people reordering or moving the same things) | Medium | Medium | Every write action is one SERIALIZABLE transaction, retried on a serialization failure or deadlock, and sibling lists are locked (`SELECT ... FOR UPDATE`) while reordered; tests run concurrent reorders and moves against a real Postgres in CI |
| Background jobs run twice with several replicas | Medium | Medium | The reminder job and the session purge take a Postgres advisory lock and skip when another instance holds it; reminders are also idempotent (`reminder_sent_for`) |
| Database unreachable or misconfigured | High | Low | The server refuses to start with a clear message; `/api/health` queries the database; Compose waits for its health check |
| Circular dependencies | High | Medium | Detect and block on creation; show clear error |
| Animation performance with many projects | Medium | Medium | Virtualize timeline; cap visible window; use `will-change` |
| Focus-view backdrop effect is janky on large roadmaps or low-end devices | Medium | Low | Blur dropped, so the backdrop only dims and desaturates (a cheap per-pixel filter on a single fixed element; done). Still to do: pause roadmap animations while defocused; fall back to dim only when the OS asks to reduce transparency or the first transition drops frames; test with a few hundred seeded projects and DevTools CPU throttling before closing. Reduced-motion users get cross-fades (done) |
| Entra SSO configuration complexity | Medium | High | Provide clear setup wizard; fallback to local auth |
| Entra account takeover via email matching | High | Medium | Match identities on (`tid`, `oid`) only; explicit linking (§7.3) |
| Auto-shift cascading too far | High | Low | Show "this will move N projects" preview and require confirmation; one-click undo. (No depth cap: a cap would leave constraints violated.) |

---

## 11. Success Metrics

| Metric | Target |
|--------|--------|
| Time to first project created | < 30 seconds from signup |
| Timeline drag response time | < 16ms (60fps) |
| Auto-shift computation time | < 100ms for 100 projects |
| Lighthouse performance score | > 90 |
| Accessibility score (WCAG AA) | Pass |
| Test coverage (backend) | > 80% |
| Test coverage (frontend) | > 70% |

---

## 12. Future Extensions (Post-MVP)

- [ ] **Real-time collaboration** — WebSockets for live timeline editing
- [ ] **Cloud sync** — Optional hosted offering on a managed Postgres
- [ ] **Reporting** — Burndown charts, velocity, resource allocation
- [ ] **Templates** — Pre-built project templates
- [ ] **Integrations** — GitHub, Jira, Slack webhooks
- [ ] **Mobile app** — React Native wrapper
- [ ] **Custom views** — User-defined dashboard widgets
- [ ] **File attachments** — Attach documents/images to tasks
- [ ] **Shared task board** — Kanban per project and across projects (dropped from Phase 4 in
      favour of the personal board)
- [ ] **Time tracking** — Log actual hours per task (tasks have no estimates; progress is task-count based)

---

## 13. Open Questions

- **Phase escalation** (§2.4): the three levels, their badges and the overdue notification to the
  project manager are decided and built. Still open: whether escalation should also sort phases
  or affect task due status.

- **Working calendar**: is a single workspace-wide calendar (weekdays, or every day with
  working weekends) enough, or do holidays and per-user availability matter for phase dates and
  due dates?

- **Multiple teams / roadmaps**: should one workspace hold several roadmaps (e.g. one per
  team), and how do they relate? The sidebar's lower area is reserved for a switcher. To decide:
  - what a roadmap belongs to (a team, a department, a user-created space) and who can see or
    join it, versus the current project membership and roles;
  - whether projects live in exactly one roadmap, and whether dependencies, phase dependencies
    and subscribers can cross roadmaps (the scheduler assumes one project graph today);
  - whether the working calendar and invitations are per roadmap or workspace-wide;
  - how the personal board and Team Overview views scope: current roadmap or all of mine;
  - how the switcher looks, and whether the roadmap URL carries the roadmap.

---

*Last updated: 2026-11-18*
