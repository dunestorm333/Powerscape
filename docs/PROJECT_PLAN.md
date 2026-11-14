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
- **Project labels** are a block to the left of each bar: the project's colour dot, its title, and — when one is set — its description wrapping below the title over up to three lines (longer text fades with an ellipsis; the full description is in the focus panel).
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
- **Notifications** go to subscribers at milestone events (project started, completed, delayed by auto-shift). Delivery is in-app (a `notifications` table + bell icon in the header) and by email (Phase 6.13): each notification type has its own In-app and Email switch in Settings > Notifications, the Profile page has a master email switch, all default on, and nothing is emailed when the workspace has no mail configured.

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
| **Mail** | Optional outbound email for invitations and password resets (Phase 6.10): `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SECURE`, `MAIL_FROM`. With the host and sender unset the app sends nothing and links are copied and sent by hand; a half-set configuration stops the app at startup. Emailed links are built from `PUBLIC_URL`; the sender domain needs SPF, DKIM and DMARC (see the README) |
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
├── email_notifications (boolean, default true)  — the Profile page's master switch for notification emails (Phase 6.13)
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
| **Profile** | The user's own preferences, opened by clicking the user's badge in the header (not a sidebar page) and closed by a ✕ that goes back: profile accent colour, appearance (theme), the email master switch and password. |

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
  GET    /api/auth/me                  → current user info, incl. notification settings, the email
                                         master switch and whether mail is configured (`mailConfigured`)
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

### Phase 2: Timeline & Dependencies

- [x] Working calendar (`packages/shared/calendar.ts`)
- [x] Auto-shift engine (topological, §6.2) with the full unit-test list
- [x] Custom SVG TimelineView with draggable project bars and live preview
- [x] Dependency links (add/edit/remove, lag/lead), visual arrows
- [x] Cycle and self-dependency detection
- [x] Pinned projects + conflict reporting; move preview/confirm dialog
- [x] Transactional move endpoint + audit batches + undo

**Deliverable**: Drag a project, see dependents shift (correctly for multi-predecessor graphs), confirm, and undo.

### Phase 3: Tasks, Project Phases & Subscribers

- [x] Task CRUD within phases, owner selection
- [x] Project phases as checklists: create/rename/reorder/delete, progress bar
      (done ÷ total), project roll-up, drag tasks within and between phases
- [x] Phase overdue notification: when a phase's end date passes with tasks still open, the project
      owner (project manager) gets one in-app bell notification (`phase_overdue`), once per overdue
      episode, from the reminder job, following the owner's overdue switch (§2.4)
- [x] Phase escalation levels: On track / Behind / Overdue, shown as a badge on the phase header
      and the roadmap phase row (§2.4)
- [x] Tests: a phase is notified once on the day after its end date passes with open tasks; empty,
      all-done, archived, completed-project and personal-board phases are skipped;
      rescheduling the end re-arms the notice; the overdue switch off suppresses it; the
      notification reaches only the project owner; blocked phases are included; the badge and the
      notice agree (`backend/tests/phaseOverdue.test.ts`, `packages/shared/src/phases.test.ts`)
- [x] Project focus view (§5.5): overlay route over the roadmap, phase
      canvas with tasks grouped by phase, inspector, project-colour theming, task detail sheet;
      basic open/close transition (refined in Phase 6)
- [x] Phase dependencies: finish → start, cycle check, blocked state, To-do gate,
      phase date moves and shifting via the shared scheduler with confirm/undo, unblock notifications
- [x] Timeline: expandable projects with phase sub-bars filled to progress; project bars filled to
      overall progress
- [x] Project subscribers + task-level overrides (add / exclude)
- [x] In-app notifications for subscriber milestone events
- [x] Tests: progress maths (incl. empty phases and roll-up), phase completion and blocking,
      multi-predecessor phases, cycle rejection, phase date shifting and project extension;
      subscriber resolution; notifications; task/phase APIs

**Deliverable**: Tasks organised into dependent phases (checklists), with notifications and subscribers.

### Phase 3.5: Project moves, move lock and roadmap phase blocks (short, between Phases 3 and 4)

This phase makes moving a project bar carry its phases with it, adds a lock to prevent accidental
moves, and makes an expanded project bar a taller block that contains its phases.

- [x] Project moves carry phases: moving a project (drag, or a dependency-driven auto-shift) shifts
      its phases' dates and their tasks' reminders by the same number of working days. The move
      preview and confirm dialog mention the phase shifts, and the whole move is one audit batch
      that a single undo reverses.
- [x] Move lock: a toggle in the roadmap header bar (next to the zoom control) that locks the project
      bars so they can't be moved, to prevent accidental drags. While locked, dragging and the
      arrow-key move do nothing, bars show a default cursor, and the header and bar labels say the
      roadmap is locked; opening a project, expanding phases and zooming still work. The toggle is
      a button with `aria-pressed`, off by default, and remembered per user in this browser (like
      the expanded rows). It only guards moves made on the roadmap, not edits made in a project's
      focus view.
- [x] Phases inside the project block: expanding a project on the roadmap makes its bar a taller
      block that extends down over the project's phase rows, with each phase drawn inside it as a
      bar on the
      same line as its label in the left column, which keeps its phase rows as today. The block
      keeps the project's colour and progress fill, and the title strip stays at the top.
      Collapsing animates the block back
      to its original single-row height and hides the phases. Dragging the block, the move lock
      and dependency arrows keep working in both states, with arrows still attaching to the
      project's own row, and the expanded state is remembered as today.
- [x] Tests: a project move shifts phase dates across weekends, applies to dependents of an
      auto-shift, and undoes in one step; the lock blocks drag and keyboard
      moves, still allows opening a project, and is remembered (and survives unavailable storage); an
      expanded project renders its phases inside a taller block and collapsing restores the
      original height; dragging and the lock work in both states

**Deliverable**: Moving a project moves its phases with it, project moves can be locked, and
expanded roadmap projects show their phases inside a taller block.

### Phase 3.6: Draggable phase dependency chains (short, between Phases 3 and 4)

Phase dependencies are set today only through the "Depends on…" picker, and the canvas never
draws the connections. This phase lets an editor drag a chain from one phase to another in the
project focus view to link them. Once connected, the chain collapses to a very small link that
shows the dependency while keeping the canvas compact.

- [x] Chain handle: each phase column header in the focus view's phase canvas has a small
      chain-link handle on its right edge, shown to editors only (viewers see the links but no
      handles). The handle has a tooltip ("Drag to a phase that waits on this one") and a
      grab cursor
- [x] Dragging the chain: pressing on the handle and dragging draws a chain of small links from
      the handle to the pointer. The chain sags and sways slightly as it follows the pointer
      (spring animation) and lengthens or shortens with the distance. It works with mouse, touch
      and pen (pointer events), and the canvas scrolls horizontally when the pointer nears its
      edge. The phase the chain starts from becomes the **predecessor**: dropping on phase B
      makes B depend on the starting phase (finish → start, §2.4)
- [x] Drop targets: while dragging, phases that can be linked highlight as the chain nears them,
      and the chain end snaps to the hovered column's header. Phases that can't be linked (the
      phase itself, an existing link, or a link that would create a cycle) are dimmed and show
      the reason, using the same rules and wording as the picker. Dropping on an invalid phase
      or on empty canvas, or pressing Esc, retracts the chain back into its handle and changes
      nothing
- [x] Connecting: dropping on a valid phase opens the existing "Make B depend on A?" confirmation
      with its shift preview (dependent phases that would move, project extension), so the
      result and undo match the picker exactly. On confirm the chain pulls tight and shrinks into
      the compact link; on cancel it retracts
- [x] Compact link: a connected dependency is drawn as a fine chain (the roadmap's chain style at
      about three quarters of its size, in the amber and indigo colours of the focus view) from the predecessor
      column's right edge to the dependent column's left edge, with a single small chain-link
      glyph (about 12 px) at its midpoint, so it takes no extra space between columns. Links to
      phases in other lanes route around columns rather than across task cards. Waiting and
      unblocked links differ by icon as well as colour (a lock on the glyph while the dependent
      phase is waiting), never colour alone. When a predecessor completes, its outgoing links play
      the existing brief unlock highlight
- [x] Link actions: hovering or focusing a compact link enlarges it slightly and shows "B waits on
      A". Clicking it (or Enter when focused) opens a small menu with **Remove link**, which uses
      the existing removal and undo. Links are keyboard-focusable in canvas order
- [x] Unchanged: the "Depends on…" picker, "Waiting on" chips and their remove buttons stay as the
      keyboard and screen-reader way to add and remove dependencies, and nothing here changes
      the API, the data model or the scheduler. The roadmap doesn't draw phase dependency links
- [x] Breaking a link: removing a dependency (link menu, chip, or undoing a new link) breaks
      its connector into chain links that snap apart and fly off, fading; reduced motion just
      removes it
- [x] Roadmap chains: project dependency arrows on the roadmap are drawn as small taut chains
      along the same curves, with a ring on each bar they attach to, following the bars' spring
- [x] Chaining projects: each roadmap bar an editor can change has a chain handle on its right
      edge. Dragging it onto another bar links them (finish → start) the same way as phases:
      targets highlight or dim with the reason, the chain snaps and pulls tight, and an Undo toast
      follows. Hovering a chain shows a glyph whose menu has **Remove link**, and the chain breaks
      apart. Linking needs edit rights on both projects; the move lock doesn't apply. Pinned
      projects are never chainable: their handle is hidden, dropping on one dims it with "Cannot
      chain pinned Projects", the Dependencies card says to unpin it, and the server refuses the
      link at either end
- [x] One chain per project: a project leads on to at most one project and waits on at most one,
      so linked projects form single lines. Once chained onward its handle is in use until the link
      is removed. The server enforces this, and the Dependencies card follows it. Phases still allow
      several links
- [x] Spacing: phase columns sit 36 px apart so a short length of chain shows between neighbours,
      and a link that skips columns routes over their tops with the same 12 px clearance from
      the columns on every side
- [x] Reduced motion: with `prefers-reduced-motion`, the chain is drawn as a straight line with no
      sag, sway, tightening or retract animation, and connecting replaces it with the compact link
      straight away
- [x] Tests: drag-and-drop from a handle onto a phase opens the confirmation with the right
      predecessor and dependent and adds the dependency on confirm; cancel, Esc and drops on
      empty canvas or invalid phases leave dependencies unchanged; self, duplicate and cyclic
      targets are refused with the picker's reasons; viewers get no handles; compact links render
      for every dependency, show the waiting lock, and remove via their menu with undo; links are
      reachable by keyboard; reduced motion skips the animations *(component tests in
      `frontend/src/components/projects/chain/PhaseChains.test.tsx` on the real `PhaseCanvas` with
      spied endpoints, plus two-phase-loop and undo cases in `backend/tests/phaseDependencies.test.ts`.
      jsdom can't turn Enter into a click, so the keyboard case checks a focusable native button;
      reduced motion is set through Motion's cached flag, which a Motion upgrade could break)*

**Deliverable**: In the project focus view, editors link phases by dragging an animated chain
from one phase to another, and every phase dependency shows on the canvas as a small link that
can be removed in place.

### Phase 3.7: Due status, pinned tasks and the floating dock (short, between Phases 3 and 4)

Tasks get a simple due status, a way to pin them for their owner, and a dock of task actions
that floats at the bottom of the focus view, where it reads as a drop target.

- [x] Due status: a task shows **Due today** and **Overdue**, in the workspace's time zone, until
      it is done (from its reminder, Phase 4.5). The status sits on task cards and in task detail,
      with Overdue in red and Due today in amber, each with an icon and text, never colour alone.
      Done tasks show no status
- [x] Pinned tasks: pinned tasks appear in a **Pinned** list in the sidebar, across all
      projects, each showing its title, project, and due status, and opening the task in its
      project's focus view when clicked. A task leaves the list when it is done, unpinned,
      deleted, or reassigned
- [x] Delegate reassigns: **Delegate** (dock or menu) always opens the reassignment dialog. It
      lists the project's members other than the current owner, and nothing changes until a new
      owner is chosen; cancelling leaves the owner unchanged. The change is one undo step and
      the new owner is notified
- [x] Floating task dock: the dock floats at the bottom centre of the project focus view, as a
      raised bar with a shadow that stays put while the canvas scrolls, so it is clearly where
      tasks can be dropped. While a task is dragged it lifts and grows slightly, each target
      shows as a larger drop target with its action, and the one under the pointer highlights. It
      sits above the canvas but below the task sheet, menus and dialogs, leaves room so the last
      task in each column can still be scrolled into view, and fits a narrow window by shortening
      to icons
- [x] Tests: Due today and Overdue across the date boundary and in the workspace time zone, none
      for done tasks; the Pinned list updates on done, delete and reassignment; Delegate
      requires a different member, cancel changes nothing, and undo restores the owner; the dock
      floats at the bottom centre while the canvas scrolls and enlarges while a task is dragged

**Deliverable**: Tasks show a simple Due today or Overdue status, can be pinned in their owner's
sidebar, and are delegated to another member, from a dock floating at the bottom of the focus
view.

### Phase 3.8: Sub-tasks, single owner and task card refinements (short, between Phases 3 and 4)

Tasks can have sub-tasks, one level deep, to break a task into steps without giving each its own
schedule. Alongside it: a project has exactly one owner, task status becomes a stepped slider on
a clearer card, roadmap blocks get borders, and a seed script builds a sample database.

- [x] Sub-tasks: a task can have sub-tasks (`parent_id`); a sub-task can't have its own, and
      always stays in its parent's phase and project. Moving the parent to another phase moves its
      sub-tasks; deleting it deletes them, as one undo step
- [x] No reminder of their own: a sub-task has no reminder, so it shows no due status and never
      triggers a notification. It does count toward the phase's progress
- [x] Simple status: a sub-task is only To do or Done, not the four-step status of a task
- [x] Promote a sub-task: a sub-task can be moved out of its parent to become a top-level task, from
      its actions menu ("Make this a task") and from its sheet. It stays in the same phase and is
      placed directly after its former parent. It keeps its title, description, owner
      and To do / Done status, and from then on has the full four-step status and can have a
      reminder. It is one undo step, which returns it under its parent
      *(implemented in `POST /api/tasks/:id/promote`. A sub-task shared with a linked task can't
      be promoted until the tasks are unlinked, and the action is hidden there)*
- [x] Single owner: a project has exactly one owner, `projects.owner_id`. Members
      are added with a role only; the owner can't be demoted below admin. Ownership changes
      through the project's Owner field or a crown button on a member, and the previous owner
      stays on as an admin
- [x] Status stepper: a task's status is a stepped slider of four icon steps (To do, In progress,
      Review, Done) with a sliding thumb, used on the task card (directly under the title) and,
      large, in the task sheet's footer beside Save. A sub-task uses the same widget with only To
      do and Done, small on its row and large in its sheet. Steps after To do are disabled while the
      phase is blocked; the arrow keys move between steps
- [x] Task card: the title, description (clamped to three lines) and status form a tinted header
      under a hard border and above a divider, followed by the badges, owner and reminder. Sub-tasks
      are listed below with a square elbow arrow and an inline "Add sub-task" (title only). The task
      sheet says "Part of ..." for a sub-task and hides its phase
- [x] Roadmap: every project block has a border in its colour (pinned stay dashed, conflicts
      red), and an expanded row shows up to six member avatars before the "+n" overflow, with
      names only for one or two members
- [x] Seed script: `npm run seed` builds a realistic sample workspace (users, projects across
      every status, phases and dependencies, tasks and sub-tasks, linked tasks, tags,
      personal boards, the shared backlog, subscribers, invitations, sessions and notifications)
      with the password `Password123`; it refuses to replace an existing database unless forced
      (`-- --force` or `SEED_FORCE=1`). See the README for connection-string examples.
- [x] Tests: one level deep, same phase and project, moves and deletes with the parent (undo
      restores all), only To do or Done, no due status or overdue notification,
      progress counts them; one owner, ownership transfer
- [x] Tests for promoting: the sub-task becomes top-level in the same phase right after its former
      parent, keeps its fields, can then have a reminder and sub-tasks of its own, and one undo
      puts it back under its parent
      *(in `backend/tests/promoteTask.test.ts`; undo and redo are covered, as are the refusals
      for top-level and mirrored sub-tasks)*

**Deliverable**: Tasks can be broken into one level of sub-tasks (and a sub-task promoted
back to a task), projects have a single owner, status is a stepped slider on a clearer card, and a
sample database is one command away.

### Phase 4: Personal Board, Tags & Search

- [x] Personal (Per-User) Kanban Board — A new section on the left hand side-bar which re-uses the
      existing code on the Roadmap view. The board looks and works like the roadmap detail (phase
      lanes, task rows, status slider, dock, sub-tasks, tags), minus phase links and
      the project inspector. Each user has a hidden personal project that never appears on the
      roadmap, in the team overview or in anyone else's search, and that even admins can't open.
      Tasks added here are separate from the Roadmap. It supports moving tasks to and from the main
      Roadmap, and both moves are one undoable step. Any task you can edit can be moved to your
      board, whoever owns it: a confirmation says it leaves the roadmap and is reassigned to you,
      and its sub-tasks go with it. It is offered in the task sheet, in the card's menu ("Move to
      my board…") and as a target, My board, in the floating dock. On the board, "Move to
      roadmap…" in the card menu or task sheet picks a project and phase. Delegate has no one to
      hand a task to there.
- [x] Team Overview — per-user workload (open tasks, tasks per project)
- [x] Tagging support - ability to tag individual tasks with coloured tags.
- [x] Filters support in the roadmap detail and the personal board, in a bar at the top by:
      - Members
      - Tags
      - Completion status
- [x] Settings — account, team management, invitations
- [x] Search HUD - Search for tasks, tags, projects and phases. It lives in the header as a
      search box and expands out into a results panel beneath it, like VS Code's search bar:
      results are grouped by type (tasks, tags, projects, phases) and update as you type, the
      arrow keys move through them, Enter opens the highlighted one and Esc closes the panel.
      Opening a result goes to it: a task or phase opens in its project's focus view, a project
      opens its focus view. The panel only shows what the user
      can access
- [x] Duplicate task - copy a task with all its sub-tasks from the card's menu or the task
      sheet, on the roadmap detail and the personal board. The copy is placed right after the
      original, keeps its owner and tags, and starts again at To do; it is one
      undoable step
- [x] Tests: personal tasks stay off the Roadmap, moving a task to and from the board (and its
      undo), tags create/assign/remove, each Kanban filter alone and combined, Team Overview
      counts (open tasks, tasks per project), search across tasks, tags, projects and phases,
      duplicating a task with its sub-tasks (and its undo)

**Deliverable**: A richer user experience for filtering individual tasks and Personal Kanban
support.

### Phase 4.5: Task reminders and dated phases (short, between Phases 4 and 5)

Tasks have no dates of their own and get an optional reminder, so dates belong to phases, which
are set directly.

- [x] Phase dates: a phase has its own start and end date. Defaults: a new project
      has no phases (they are added manually); a first phase starts on the project's start, and a
      later phase starts and ends on the working day after the previous phase ends. A phase must
      sit within its project's dates (with the offer to extend the project), and moving its end
      shifts dependent phases with the "this will move N phases" confirmation and undo. Empty
      phases keep their dates
- [x] No task dates: tasks have no start or due date anywhere (card, sheet, forms, API, data
      model), and nothing about a task moves a phase's dates. Sub-tasks have no dates either
- [x] Reminder: every top-level task can have a reminder, a date and time in the workspace's time
      zone, set in the task sheet and shown on the card. It is optional; a task without one
      never notifies. When it is reached, the task's owner gets one in-app notification
      (`task_reminder`) linking to the task. It isn't sent for done or unowned tasks, and changing
      the reminder after it fired arms it again. Sub-tasks have no reminder
- [x] Due status from the reminder: a task shows **Due today** on its reminder's day and
      **Overdue** once the reminder time has passed until it is done. The
      Pinned list orders by reminder (none last)
- [x] Moves and shifts: when a phase moves (a project move, a dependency shift or a schedule
      change), its tasks' reminders move with it by the same number of working days, keeping
      their time. Moving a task to another phase, to the board or to the roadmap keeps its
      reminder; "Move to roadmap…" picks only a project and phase
- [x] Personal board: board phases have no dates at all (no date fields, no escalation,
      no shifting), while board tasks have reminders, due status and notifications exactly as on
      the roadmap
- [x] Tests: phase dates set directly, defaults for new phases, project bounds and
      dependency shifting from a phase's own end, empty phases keeping their dates; tasks
      rejected with dates; reminder sent once at its time to the owner, skipped for done and
      unowned tasks, re-armed when changed; Due today and Overdue from the reminder across the
      time-zone boundary; reminders moving with a shifted phase; board phases without dates and
      board reminders

**Deliverable**: Phases carry the dates and tasks carry an optional reminder that notifies their
owner, on the roadmap and the personal board alike.

### Phase 4.6: Unified schedule calendar (short, between Phases 4.5 and 5)

Phase dates are set in one place per project: a single Schedule calendar shows every phase of
the project and lets you pin each one's start and end on it.

- [x] Schedule calendar: a "Schedule" button in the project focus view (and "Schedule…" in a phase's
      menu, or a click on its dates, which open on that phase) opens one dialog with a single scrolling calendar of whole
      months from the project's start to its end (wider if a phase already lies outside).
      Every phase is drawn on it as a coloured band (up to three stacked on a day, the selected
      phase thicker), with the selected phase's start and end days marked S and E. Weekends are
      shaded and days outside the project can't be pinned. Only editors see it, and not on the
      personal board, whose phases have no dates
- [x] Pinning: a list of the phases sits beside the calendar, each showing its dates and length in
      working days. Pick a phase, then click a day to pin its start and the next click pins its
      end (a Start/End toggle switches between them). Pinning a start after the end moves the end to
      the same day, and an end before the start moves the start back, so a range never inverts.
      Arrow keys move between days. All pins are held in the dialog and saved together with Save
      dates, as one undoable step; Cancel discards them
- [x] Compact: a "Compact phases" button lays the phases out back-to-back in their order: the
      first keeps its start and each next one starts the working day after the previous one ends,
      keeping its length in working days. It also pulls overlapping phases apart and doesn't
      touch phase dependencies. It fills the calendar for review (it can run past the project's
      end, which is flagged and blocks Save) and nothing is saved until Save dates
- [x] Expand: an "Expand phases" button next to Compact stretches the phases across the project
      in their order: it splits the project's span, from its start to its end, into consecutive
      blocks of equal calendar days (weekends counted), so the first phase starts when the project
      starts and the last ends when it ends. A span that doesn't divide evenly gives the spare day
      to the earlier phases; when there are more phases than days every phase still gets one day
      and the overflow past the project's end is flagged and blocks Save, as with Compact. It
      doesn't touch phase dependencies, and nothing is saved until Save dates
- [x] Project dates in the dialog: the list starts with the project's own dates. Selecting it and
      clicking days pins its start and end on the same calendar (marked PS and PE). Moving the
      start carries every phase with it by the same working days, keeping their spacing. Project
      dates and phase pins are saved together by Save dates as one undoable step: the project move
      previews and pushes dependent projects (listed in the confirmation), its own phases are taken
      as pinned rather than shifted again, and a phase ending after the pinned end extends the
      project in the same save. A project with no phases can still have its dates set
- [x] New phases: a new phase is created with the default dates (starting and ending the working
      day after the previous phase ends) and pinned on the calendar afterwards; the phase menu
      links to the Schedule calendar
- [x] Phases can't be moved from the roadmap: the phase sub-bars on the roadmap only open the
      project's focus view at that phase, with no dragging
- [x] Apply as entered: the dates pinned are applied as given. Phases that wait on a pinned phase
      are pushed later only where a dependency is violated, never earlier, and the "this will
      move N phases" confirmation lists them (with the phases the user pinned marked) before
      saving; if a push would pass the project's end it offers to extend the project, as
      elsewhere. A phase pinned in the same save is never pushed: pins that break a dependency
      among themselves are refused with the earliest start allowed
- [x] Reminders: a saved change of a phase's dates moves its tasks' reminders by the same number
      of working days as the phase's start moved, keeping their time, as for any phase move. A
      moved reminder never lands on a weekend: a Saturday goes to the Friday before and a Sunday to
      the Monday after (this applies to every reminder move: phase shifts and project moves).
      With working weekends (Phase 6.19) a weekend is a working day, so a reminder may land on one
- [x] Tests: the schedule endpoint applies several phases as one step (and its undo), dependents
      pushed with their reminders, pinned phases never pushed, refusal naming the earliest start,
      project end and start effects, no-op edits, body validation, other projects' phases,
      viewer and outsider access; the shared preview and schema; compacting (gaps, overlaps,
      weekends, lengths kept); expanding evenly (the spare day going early, a lone phase and none,
      more phases than days overflowing the project); setting the project's dates with the phases
      (phases carried with its start, reminders moved, dependent projects pushed, project-only
      dates, one undo); pinning a start or an end (dragging the other end along), the months the
      calendar spans, the phases covering a day, changed-pin detection, inline validation, and the
      schedule confirmation in the frontend helpers
- [x] Same calendar everywhere: the project's Schedule card opens this calendar (`ScheduleCalendar`)
      under its Dates field, with the phases drawn on it and Start/End pinning as in the dialog.
      Reschedule still previews and moves only the project's dates, so its phases stay put. The
      New project dialog shows it beside the form

**Deliverable**: A project's phase dates are pinned together on one Schedule calendar.

### Phase 4.7: Reopening a sub-task reopens its Done task (short, between Phases 4.6 and 5)

A task that was marked Done stays Done today when one of its sub-tasks is unticked again. This phase
makes the task fall back to Review so it can't sit complete with open work under it.

- [x] Auto-revert: when a task's status is Done and one of its sub-tasks is set back to To do (or a
      new open sub-task is added to it), the task's status changes to Review in the same step.
      A task that is not Done is left alone. The revert applies wherever the sub-task is
      toggled (task card, sub-task sheet, focus view)
- [x] Undo: the sub-task change and the task's revert are one undoable step, so undo restores both
      the sub-task and the Done status
- [x] Feedback: the status slider moves back to Review straight away, with no extra confirmation
- [x] Tests: unticking a sub-task of a Done task reverts it to Review; adding an open sub-task to a
      Done task does too; non-Done tasks keep their status; unticking on a task whose other
      sub-tasks are all Done still reverts; undo restores both; the status change is returned to the client

**Deliverable**: A task marked Done drops back to Review as soon as one of its sub-tasks is reopened.

### Phase 4.8: Whole-chain phase unlocking (short, between Phases 4.7 and 5)

A phase that is chained to others, directly or through a run of phases, stays locked until every
task in every phase before it in the chain is done, not only in the phase it directly follows.

- [x] Whole-chain blocking: a phase is blocked while any phase upstream of it is incomplete,
      following its dependencies all the way back (if phase 3 depends on 2 and 2 depends on 1,
      phase 3 waits on both 1 and 2; a phase with several predecessors waits on all of their
      chains)
- [x] Waiting on: the lock and the "Waiting on" chips list every incomplete upstream phase, the
      direct ones first and the indirect ones marked as such, so it is clear why a phase is
      locked. Dependency arrows and the stored links are unchanged (only direct links are drawn
      and edited)
- [x] Unlocking: a phase unlocks, with its brief highlight and the "you can start" notification
      to its tasks' owners, only when the last incomplete upstream phase completes. Re-blocking
      works the same way: reopening or adding a task in any upstream phase locks every downstream
      phase again, and tasks already past To do in them keep their status
- [x] Empty phases: a phase with no tasks counts as complete for the phases after it only once it
      is itself unblocked, so an empty middle phase can't be used to skip the chain
- [x] Tests: blocking through a chain of three or more phases, a phase with two chains converging,
      an empty middle phase, a diamond shape, listing direct and indirect "Waiting on" phases,
      unlocking and its notification only when the last upstream phase completes, re-blocking from
      a reopened task or sub-task upstream (including the Phase 4.7 revert of a Done task),
      guarded status changes (a task can't leave To do while blocked), and the personal board
      (no phase dependencies, so unaffected)

**Deliverable**: A chained phase unlocks only when all the phases before it in the chain are fully
done.

### Phase 4.9: Search bar improvements (short, between Phases 4.8 and 5)

The Search HUD (Phase 4) gets a visible scope, a member filter and a more readable results panel.

- [x] Scope breadcrumb: the search box and its results panel show a breadcrumb naming where the
      search runs (the scopes are listed below), and the results are limited to that scope.
      Clicking another crumb switches the scope for that search without leaving the current view.
      Default: the scope resets each time the box is opened
- [x] Readable panel: the results panel and search box are given a solid, near-opaque surface
      (less transparency or blur) so result text, group headings and the highlighted row stay
      legible over the roadmap or board behind them, in light and dark themes, meeting the
      same text contrast as the rest of the app
- [x] Member filter: on the Roadmap scope, search also finds members by name (a Members group in
      the results). Picking one doesn't navigate: it adds a removable chip in the panel and
      narrows the task results to tasks that member owns, so several members can be combined (any
      of them) and a query can be left empty to list their tasks. It is not offered on My board,
      which only holds your own tasks, so the chips are hidden and ignored there (and come back when
      the scope switches back)
- [x] Prefixes: a leading character limits the search to one kind of result: `@` members, `&`
      tags, `%` projects, `!` tasks. The rest of the text is the term, and a bare prefix lists that
      kind. Picking a member adds it as a filter chip; picking a task or project opens it as
      usual. Phases have no prefix and
      are only found without one. A hint line in the panel lists the prefixes. Default: only a
      prefix at the very start counts, so "plain @ann" is an ordinary search
- [x] Shortcut: Ctrl+F focuses the search box (selecting its text) from anywhere in the app and
      starts the search in the current view's scope; `/` also focuses it but starts the search on
      All. Neither does anything while typing in a text field, a text area or a dropdown, where
      cutting and typing keep their usual meaning, and neither needs another modifier (on macOS
      Ctrl+F is the Control key, not Command)
- [x] Search scopes: All, Roadmap, My board and Backlog. The Backlog
      is its own scope; All searches all three. Alt+0 (All), Alt+1 (Roadmap), Alt+2 (My
      board) and Alt+3 (Backlog) jump straight to one; the crumbs show the keys. A search opened with Ctrl+F starts in the
      current view (Roadmap, My board or Backlog on their pages and a project's; All on other
      pages), and one opened with `/` starts on All
- [x] Tests: results limited to the active scope for tasks, tags, projects and phases (and My
      board results never leaking into Roadmap scope or the reverse), the breadcrumb following
      the current view and switching scope, member
      results and the owner filter (one, several, an empty query, never on the board), each
      prefix limiting results to its kind (and a bare prefix listing it, a prefix mid-text being
      ordinary), the Ctrl+F and `/` shortcuts (alone, not in text fields, and their starting
      scopes), and the panel's text contrast in both themes

**Deliverable**: Search shows which scope it covers, can be narrowed to chosen members, and
stays readable over the page behind it.

### Phase 4.11: Roadmap phase rows (short, between Phases 4.9 and 5)

The phases drawn under an expanded project on the roadmap were thin lines with small text. They are
made much taller so the space in the project block is used more efficiently, and the roadmap
can collapse or expand every project at once.

- [x] Taller rows: each phase line under an expanded project is about 60% taller (48 px instead of
      30) with a phase bar of 34 px instead of 16, and the name and progress beside it are
      larger (13 px). The project's own bar, the label column and the dependency arrows keep
      lining up, since every position comes from the same row layout
- [x] Collapse all: a button in the roadmap's controls reads "Collapse all" while any project
      shows its phases, and closes every project's phases at once; when none is open it reads
      "Expand all" and opens them all. The choice is remembered per user in this browser, like
      a single project's toggle, and it covers every project on the roadmap
- [x] Tests: the row layout, label column and block height follow the phase row height (they are
      tested against it, not a fixed number), and expanding or collapsing every row at once and
      remembering it per user

**Deliverable**: Expanded projects on the roadmap show their phases as larger, easier to read bars,
and one button collapses or expands them all.

### Phase 4.12: A Roadmap target, the pinned group and the pin button (short, between Phases 4.11 and 5)

Pinning a task takes it over, the personal board's dock gets a Roadmap target that mirrors My
board, and the sidebar's pinned tasks get a more prominent home.

- [x] Pin takes the task over: dropping a task on the dock's **Pin** target, or choosing it from
      the menu, pins the task and reassigns its owner to the signed-in user in the same
      undoable step. A task that is already pinned but owned by someone else is still taken
      over. The former owner isn't notified, and the new owner (you) gets no notification
      for your own action
- [x] Roadmap target: on the personal board the dock has a **Roadmap** target, in the place
      of My board (which is only offered on the roadmap). Dropping a top-level task on it opens
      the same project-and-phase picker as "Move to roadmap…" in the card menu and task sheet,
      and the move is one undoable step. Sub-tasks can't be dropped on it. It is a drop target
      like My board, so the menu route stays the keyboard alternative
- [x] Pinned group: the sidebar's Pinned list moves to the bottom of the sidebar, just above the
      account row, and the whole group (heading and all pinned tasks) sits inside one red border
      that glows and pulses slowly (a 4 second cycle), not each task. With nothing pinned the
      group keeps a plain border and doesn't glow. With reduced motion the pulse stops and the
      glow stays steady. A long list scrolls inside the group, which takes at most 40% of the
      sidebar
- [x] Pin button: every top-level task on the roadmap and the personal board has a pin icon just
      left of its "..." menu, and the task sheet has the same pin beside its close button (for
      editors). One click pins: the task's owner becomes the signed-in user, in one undoable step
      with the usual toast, and it appears in the sidebar's Pinned group. A task that is already
      pinned for you shows a filled red pin, and clicking it unpins: the task keeps its owner.
      Sub-tasks have no pin
- [x] Task sheet has every card-menu action: besides Duplicate, Move to my board, the pin and the
      Phase field it already had, the sheet gets Move up, Move down (top-level tasks, among the
      cards shown in the phase) and the delete action, which asks to confirm and closes the sheet
      once deleted
- [x] Tests: pinning a task sets the pin and the owner in one patch and undo restores both

**Deliverable**: Dropping a task on Pin takes it over and pins it, the personal board's
dock moves a task to the roadmap through the project and phase picker, and the pinned tasks sit
in a glowing red group at the bottom of the sidebar, with a pin button on each task to put it there.

### Phase 4.13: Task panel, titlebar and pinning refinements (short, between Phases 4.12 and 5)

A round of interface changes on top of the earlier phases: the task panel sits beside the phase
canvas, and search lives in a full-width titlebar that stays usable above a project's focus view.

- [x] Pinned tasks carry no label: a pinned task shows no badge on the card or in the task
      sheet. The sidebar's empty Pinned message reads "Tasks you pin show up here."
- [x] Beside the canvas: opening a task puts the panel on the right of the phase canvas and the
      canvas narrows to the space left of it. The columns keep their size and scroll sideways
      within that space, the filter bar and ruler fit it, and the floating dock is centred in the
      free area so the panel never covers it. The panel doesn't dim or lock the canvas and
      has no click-away backdrop: the canvas stays usable beside it, clicking another task opens
      that task in the panel, and Esc or the close button closes it. On narrow screens (under
      640 px) it still covers the whole view. Its left corners are rounded
- [x] Switching tasks: picking another task while the panel is open keeps the panel in place at
      its width, so the canvas doesn't resize or jump; only the panel's content changes, sliding
      out to the left and the next task sliding in from the right (a quick fade with reduced
      motion)
- [x] Resizable: dragging the panel's left edge (or the arrow keys when it has focus) changes
      its width, from 384 px up to what leaves the canvas 320 px. The width starts at 576 px and
      is remembered in this browser
- [x] Titlebar: the header runs across the whole window, above the sidebar: the Powerscape logo
      and name on the left, the search box in the middle and the notification bell at the top
      right (its list opens right-aligned beneath it). The sidebar starts below it with the
      navigation
- [x] Search above the focus view: the header stays on top, undimmed and usable, while a project's
      focus view is open. The focus view starts below the header, and using the search box
      doesn't close it. For that the focus view isn't modal: it doesn't trap focus or lock
      the page behind it, and Esc closes it
- [x] Tests: the task panel's width limits and its remembering (including unavailable storage)
- [x] Drag a filter chip onto a task: the tag and member chips in the filter bar can be dragged
      onto any task card section or sub-task row (the target highlights). A tag is added to the
      task's tags; a member becomes its owner (an undoable save, with a toast). This is a shortcut
      for the task sheet's Tags picker and Owner field, which already offer both, so the sheet
      needs no new action

**Deliverable**: The task panel sits next to the phase canvas, which shifts left to make room, and
can be resized; search sits in a full-width titlebar that stays usable over a project's focus
view; pinned tasks carry no label.

### Phase 6: Polish & Animations

- [x] Motion.dev spring animations on timeline
- [x] Staggered dependent project shifts
- [x] Micro-interactions (hover, click, completion)
- [x] Focus transitions (§5.5): shared-element zoom from the bar, colour flood,
      staggered content, task-level zoom, reduced-motion and low-power fallbacks
- [x] Light, dark and device (follow OS) themes, saved per user (chosen in the Profile page's
      Appearance section)
- [x] Responsive layout: full editing on desktop and tablet; read-only timeline and task views on mobile
- [x] Keyboard shortcuts

**Deliverable**: A polished, delightful user experience.

*Notes on this phase.* The focus view's shared-element zoom, colour flood and
staggered content were already in place (the task-level "zoom" is the task panel's spring slide
beside the canvas, from Phase 4.13).
Phase 6 added: a low-power fallback that swaps the zoom for a short cross-fade when the user
prefers reduced motion, the OS asks to reduce transparency, or the first transition is measured to
drop frames (the flag is remembered for the session — `frontend/src/lib/lowPower.ts`); the roadmap
stops animating while a project is focused; micro-interactions (bar/card/column hover lifts and a
completion "pop" on the status stepper, plus a confetti burst from the top of the screen when the
edit that lands a phase's last open task completes it — `frontend/src/lib/confetti.ts`); a mobile
(< 640px) read-only mode for the timeline, board and task views; and global keyboard shortcuts
(`/` search, `n` new project, `?` help, `g` then `r`/`b`/`l`/`t`/`a`/`s` navigation; its hint sits
where the task dock does, in the dock's style, slides the dock off screen for the five seconds it
is up, then swaps back). See `frontend/src/lib/{responsive,shortcuts,microInteractions}.ts`.

### Phase 6.4: Shared backlog (between Phases 6 and 6.5)

The workspace gets a shared backlog: a sidebar section that holds unscheduled tasks for the whole
workspace, not inside any project phase, so it has no lanes or dates. Tasks reach it from the
roadmap or the board and lose their reminder. The floating dock's targets are Pin, Backlog,
Delegate, My board and Eliminate.

- [x] Dock: the floating dock at the bottom of the focus view and on the board has the
      targets Pin, Backlog, Delegate, My board and Eliminate (My board only on the roadmap).
      Dropping a task on Backlog moves it to the shared backlog; dropping on Pin, Delegate or
      Eliminate does the same as their menu entries
- [x] Pin is a flag: a task has a stored pinned flag. Pin sets the flag and
      assigns the task to the signed-in user. The owner's Pinned sidebar list shows their flagged
      tasks, ordered by reminder (none last). Unpin clears the flag and keeps the owner
- [x] Delegate reassigns: Delegate in the card menu and dock opens the owner picker to hand the task
      to someone else. It does the same as the task sheet's Owner field, as one undoable step
- [x] Eliminate deletes: Eliminate in the card menu and dock deletes the task after a confirmation
      that names it and its sub-tasks. It is undoable (default chosen here: an undo window, like
      the other undoable actions)
- [x] Backlog view: a new sidebar section, placed next to My board. It shows every backlog task in
      the workspace as a grid of cards that wraps across rows (horizontal) and down the page
      (vertical), with no phase lanes, no phase headers and no dates. Cards look like board task
      cards (title, owner, tags, sub-task progress, status). Cards can be dragged to reorder within
      the grid; the order is saved for the workspace, so everyone sees the same order
- [x] Backlog is global: there is one backlog for the workspace, not a personal one and not inside
      any personal project. Every signed-in user can see it and its tasks follow the normal access
      rules for tasks. Backlog tasks appear in search like roadmap tasks and in the team overview
      under their owners
- [x] Creating in the backlog: a "New task" action in the backlog view adds a task straight into
      it. Its owner is optional and defaults to none
- [x] Unowned tasks: a backlog task may have no owner. An unowned task never notifies, as today
- [x] Moving to the backlog: "Move to backlog" in the card menu (roadmap and board cards) and in the
      task sheet, plus a Backlog target in the floating dock on the roadmap and the board. It works
      for any task the user can edit, whoever owns it. It shows the same confirmation as "Move to my
      board…" but says the task leaves its phase or board, and its sub-tasks go with it. The
      owner is kept (no reassignment), since the backlog is shared. This is one undoable step, like
      the board moves
- [x] Reminder cleared and disabled: moving a task to the backlog clears its reminder and turns
      reminders off for it. The reminder field in the task sheet is shown disabled, with the text
      "Backlog tasks have no reminder", and no notification is sent for it. Moving the task out
      of the backlog leaves the reminder off until it is set again. Undo restores the old reminder
      and its state
- [x] Leaving the backlog: "Move to my board…" and "Move to roadmap…" (which picks a project and
      phase, as on the board) are offered on backlog cards and in the task sheet. Moving out
      keeps the task's tags and sub-tasks, and it stays without a reminder. "Move to my board…"
      reassigns the task to the user, as on the board; "Move to roadmap…" keeps the owner
- [x] Pin from the backlog: pinning a backlog task assigns it to the signed-in user and sets the
      pinned flag, in one undoable step. The task stays in the backlog and keeps its reminder off,
      and it appears in the user's Pinned list. It is not moved to their board
- [x] Same actions in both places: Pin, Delegate, Eliminate, Backlog, Move to my board and Move to
      roadmap are offered on the card menu and in the task sheet
- [x] Filters: the tag, member and completion filters work in the backlog
- [x] Tests: Pin, Delegate and Eliminate each as one undoable step;
      moving from the roadmap and from the board clears and disables the reminder; a backlog task
      never notifies, including unowned ones; the reminder field is disabled in the sheet; undo
      restores the reminder; sub-tasks move with the task; moving out keeps tags and sub-tasks
      (owner kept for "Move to roadmap…"); pinning from the backlog keeps the task in the backlog with the flag and owner set;
      the grid order is saved for the workspace and survives reload; another user sees the same
      backlog and order

**Deliverable**: The workspace has one shared backlog in the sidebar, a
grid of unscheduled tasks that can be created in or moved into from the roadmap or the board.
Tasks in it lose their reminder, and any user can move them back out.

*Implementation notes.* Tasks have `is_pinned` and a nullable `owner_id`; the workspace's hidden
backlog project is one per database, enforced by a partial unique index. The backlog reuses the
hidden-project pattern from the
personal board: `backend/src/services/backlogService.ts` serves `GET /api/backlog`,
`POST /api/backlog/tasks`, `POST /api/backlog/reorder` and `POST /api/tasks/:id/move-to-backlog`,
and the frontend adds `BacklogPage` at `/backlog` with a wrapping card grid, shared order, filters
and the same task sheet and card-menu actions.

### Phase 6.45: Reordering sub-tasks (short, between Phases 6.4 and 6.5)

Sub-tasks have an order (`order_index`). This phase makes it editable in the card and in the
sub-task's sheet.

- [x] Drag within the parent: a sub-task row drags by a grip (shown on hover, like the card's) and
      drops before or after another sub-task of the same task, with the usual drop indicator.
      Cards keep their own order. New sub-tasks still go at the end
- [x] Move up and Move down: in the sub-task's "..." menu and in its task sheet, the two entries
      move it one place among its siblings and are disabled at either end. They appear in both
      places in the same change, as the card menu and the sheet must match
- [x] Saved order: the order is stored on the sub-task as today and is shared — every user sees
      the same order in the card and after a reload, like the cards' order. One reorder is one
      undoable step with no toast, as moving a card within a phase is, and it is allowed while the
      phase is blocked (only status changes are gated)
- [x] Wherever sub-tasks appear: reordering works on roadmap cards, personal board cards, backlog
      cards and in the sheet, and each list shows the saved order
- [x] Linked tasks: reordering the sub-tasks of a linked task reorders the shared list on both
      cards, as one undoable step
- [x] Later steps keep the order: duplicating a task copies its sub-tasks in their order, promoting
      one leaves the rest in order and contiguous, and deleting one does the same
- [x] Tests: a dropped sub-task lands between the right siblings, the order survives a reload and
      another user sees it; Move up / Move down in the menu and in the sheet, disabled at the ends;
      one reorder is one
      undo step, including on a linked task, where both cards follow; reordering works in a
      blocked phase; duplicate, promote and delete leave the remaining sub-tasks in order. The
      API cases are in `backend/tests/subtaskOrder.test.ts`; the frontend has no component tests,
      so its list logic (drop slot to index, Move up / Move down ends, the mirrored move on a
      linked card) is unit-tested in `phaseCanvas.test.ts` and the card, menu and sheet were
      checked in the browser
- [x] Promote fix: promoting a sub-task used to leave a gap in its former siblings' order; they
      now close it, keeping their order (`promoteTask` renumbers them in the same undo batch)

**Deliverable**: Sub-tasks can be dragged into the order they are done in, or moved with Move up /
Move down, from the card or the sheet, and everyone sees that order.

### Phase 6.5: Postgres (between Phases 6 and 7)

Postgres is the only database. Pre-1.0 databases are not supported, so nothing is converted: the
1.0 schema is written fresh for Postgres, and the app can run as several replicas.

- [x] Postgres only: there is no option to run on another database
- [x] Connection: the backend uses postgres.js with a connection pool, configured by
      `DATABASE_URL` (pool size from `DATABASE_POOL_SIZE`, default 10). In production the server
      refuses to start, with a clear message, if `DATABASE_URL` is missing or the database can't
      be reached
- [x] 1.0 schema: a single Postgres `001_init.sql` using native types: identity columns,
      `boolean`, `timestamptz` for timestamps and `date` for calendar dates, `citext`, and
      `RETURNING` to read new ids. Dates and timestamps reach the code as ISO strings. The
      migration runner (`schema_migrations`, one
      transaction per file) stays for post-1.0 migrations. Existing development data is not
      carried over; the seed script rebuilds a sample database. *(Also: `jsonb` for audit
      snapshots and notification payloads, `timestamp` for reminders (a wall-clock time in the
      workspace zone, read as `YYYY-MM-DDTHH:mm`), and a migration advisory lock so replicas
      starting together apply each file once.)*
- [x] Async data access: every service and route awaits its queries. Transactions use
      `sql.begin(async (tx) => ...)`, and nested service calls inside a transaction use that
      transaction's connection
- [x] Concurrent writes: requests can interleave, so read-then-write paths lock the rows they
      change (`SELECT ... FOR UPDATE`) or retry on serialization failure. This covers task and
      phase reordering, moving tasks and projects, phase shifts and their cascades, undo, and
      linked tasks. One action is still one transaction and one `audit_log` batch, so a single
      undo still reverts it. *(Done both ways: every write action is a SERIALIZABLE
      transaction retried on a serialization failure or deadlock, with all its reads inside, and
      sibling lists, phase lists, the backlog order and the project row being edited are locked
      `FOR UPDATE`. First uses of the backlog and a personal board insert with `ON CONFLICT`.)*
- [x] Several replicas: the reminder job and the expired-session purge each run on only one
      instance at a time, using a Postgres advisory lock. The login and registration rate limit
      stays in memory, so it applies per instance
- [x] Backups: backups are Postgres's job: `pg_dump` in the deployment guide, or the hosting
      provider's own. The app has no backup schedule of its own. Phase 7's backup/restore drill
      uses `pg_dump` / `pg_restore`
- [x] Docker: both Compose files have a `postgres` service (pinned major version, named volume
      `postgres-data`, health check) that the app waits for. `.env.example` has
      `DATABASE_URL`, and `npm run dev` uses the Compose database
- [x] Docs: this plan (§3 architecture, technology decisions and deployment,
      §4.2 DDL, §10 risks, §12 cloud sync) and the README describe Postgres
- [x] Tests: the suite runs on PGlite in-process with a fresh database per test file, and CI also
      runs it against a real Postgres service. Tests cover: startup failure without a database, the 1.0 schema's
      constraints and cascades, two concurrent moves or reorders of the same tasks giving a
      consistent order, the advisory lock letting only one instance run the reminder job, and the
      ISO date strings round-tripping unchanged

**Deliverable**: Powerscape runs on Postgres only, with a single 1.0 schema, and can run as more
than one replica behind a load balancer.

### Phase 6.55: Due, overdue and assignment notifications (short, between Phases 6.5 and 7)

Tasks with a reminder only told their owner when the reminder time arrived. They now also warn
beforehand and when late, subscribers hear about them too, and being added to a task notifies you.

- [x] Almost due, due and overdue: the reminder job sends `task_due_soon`, `task_reminder` and
      `task_overdue` once each per task, person and reminder value (changing the reminder arms
      them again), to the owner and the task's effective subscribers
- [x] Added to a task: creating a task for someone else notifies them (`task_delegated`, as
      reassigning already did), and subscribing someone to a task, or taking an exclusion off,
      notifies them (`task_subscribed`); never the person who did it
- [x] Settings > Notifications: per user, switches for almost due, due, overdue, assigned to me
      and subscribed, plus how long before and after the reminder the first and last are sent
      (stored on the user as `notification_settings`; defaults all on, 24 hours)
- [x] Tests: each stage once at its time, re-arming, done tasks, subscribers and exclusions,
      per-user switches and lead times, settings validation, assignment on creation, subscription

**Deliverable**: Owners and subscribers are warned before a task is due, when it is, and when it
is late, and anyone given or subscribed to a task is told, all configurable per user.

### Phase 6.6: Horizontal and vertical phase layouts (between Phases 6.55 and 7)

The focus view always lays phases out as columns, which leaves tall or narrow windows with cramped
columns and unused height. A three-way layout choice lets each viewer transpose it: phases stay
across in Horizontal, or stack as rows in Vertical with their tasks running left to right. Both
layouts offer the same actions.

- [x] Layout toggle: a three-way Auto / Horizontal / Vertical control sits beside "Collapse
      sub-tasks" in the phase canvas toolbar, so the project focus view and My board both get it
      (the shared backlog has no phases and is unchanged). It is a segmented `radiogroup` with
      arrow-key/Home/End support and the current mode marked; **Vertical is the default** (familiar
      from other project and task tools), Auto is only ever the user's own choice, and the choice is
      remembered per user in this browser (like the roadmap's move lock), starting at Vertical when
      storage is unavailable. The whole toolbar gives the Kanban filters priority for the width:
      on a canvas narrower than 900 px it collapses into one "…" overflow menu carrying the same
      actions (including the mark for the current mode), and reappears as the pill when there's
      room again. Switching layouts animates like the Phases ↔ Details tabs: the
      current layout lifts away and the next rises into place, with reduced motion falling back to
      a short cross-fade. The leaving subtree keeps its own layout while it fades (a pinned
      context scope, so chains and cards don't morph into the new layout mid-fade), and the
      dependency chains fade in only after the phases and cards have risen in. *(Built in
      `8557795` and `1edf33e`; the state lives in `usePhaseLayout` in `frontend/src/lib/phaseLayout.ts`.)*
- [x] Auto: lands on Horizontal when the window is at least as wide as it is tall (a square
      window too) and on Vertical when it is taller than wide, and follows resize and orientation
      changes while Auto is selected. It measures the window, not the panel, and a locked
      Horizontal or Vertical is never overridden by a resize. *(`autoLayout` / `resolveLayout`;
      the reversed rule from `c8a5c11` is fixed.)*
- [x] Horizontal: today's layout, unchanged — phases as columns left to right under the date ruler,
      each phase's tasks stacked top to bottom inside its column.
- [x] Vertical: phases as full-width rows in phase order from the top. Each row keeps its header
      (name, dates, progress, blocked/behind state, actions) and shows its cards in one
      left-to-right strip that scrolls sideways, with the card that was topmost in Horizontal at the
      far left and the rest in the same order. Sub-tasks stay stacked inside their card,
      "Add task" sits at the end of the strip, and the add-phase control sits
      below the last row (right of the last column in Horizontal). It is one column-width strip in
    both layouts — 280 px, never the full row width — and slimmer in Vertical (h-12), so it
    reserves no empty band of height there.
- [x] Reordering and moving work in both layouts: a dragged phase shows its insertion line above or
      below rows (left or right of columns) from the pointer's Y (or X) position, and a dragged task
      lands at the card whose left-to-right midpoint it passes within that phase; the phase menu
      says Move up / Move down in Vertical instead of Move left / Move right. With filters on, the
      drop still maps back to the full card order. *(Implemented in `8557795`; `taskSlot`,
      `phaseSlot`, `phaseMoveLabels` and the filtered-order mapping are covered by
      `phaseLayout.test.ts`.)*
- [x] The rest of the canvas works the same in Vertical: the date ruler stays a horizontal date axis
      (it is the project's timeline, not the phase list) and clicking a bar, or a notification's
      phase, scrolls its row into view; phase dependency chains (handle, arrows, blocked/waiting
      badges), Schedule and rename dialogs, collapsed sub-tasks, the task sheet beside the canvas
      and the task dock keep working. *(Implemented in `8557795` and `1edf33e`: `focusPhase` uses
      `scrollIntoView`, and the chain overlay routes rows with `routeLinkVertical`. Not yet checked
      by hand in a browser.)*
- [x] Read-only views keep the toggle (viewers, archived projects, mobile), even though dragging and
      moving are disabled there; they open in Vertical like everyone else, and a phase's cards stay a
      sideways strip that can be scrolled without dragging. *(`CanvasActionsMenu` always includes
      `LayoutToggle`; only Schedule and Add phase depend on `canEdit`.)*
- [x] Tests: the auto rule (wide → Horizontal, tall → Vertical, resize re-evaluating only in Auto),
      the Vertical default and an invalid or unavailable store falling back to Vertical, the choice
      remembered per user, the toggle working without edit rights in the project view and on My
      board, card order left to right matching the phase's task order, task drop slots from X
      midpoints and phase slots from Y midpoints (including with filters) and the up/down menu
      labels (`phaseLayout.test.ts`, `PhaseLayout.test.tsx`). Browser checks of both layouts for
      dragging, dependency chains, ruler focus, add phase and the Auto switch as the window changes
      shape move to Phase 7's E2E suite.

**Findings (2026-11-12).** The reversed Auto rule is fixed and the default is Vertical, by the
user's choice: Auto is unfamiliar to people coming from other project tools, so it is an
intentional opt-in rather than the starting point. Not yet checked by hand in a browser.

**Deliverable**: Each viewer can show a project's phases as vertical rows (the default) or
horizontal columns, or opt in to letting the window's shape choose, with every phase and task
action working the same in both, and the choice remembered in their browser.

---

### Phase 6.7: Linked sub-tasks: links between tasks (short, between Phases 6.6 and 7)

A link joins any two top-level tasks in the same board: they stay ordinary, separate cards, and
only their sub-task list is shared.

- [x] Create linked sub-task: any top-level task has a "Link sub-tasks..." action in its card
      menu and in its task sheet (the two must match). It opens a linking menu
- [x] Linking menu: lists the other top-level tasks on the same board, searchable by title, each
      row showing its title, phase, owner and sub-task count. The board is the project for a
      project task, My board for a personal-board task and the backlog for a backlog task. Tasks
      already linked to this one are not offered. Sub-tasks and tasks of other boards are not
      listed
- [x] Link semantics: linked tasks stay separate cards, in any phase, with their own title,
      owner, status, tags and reminder, and move independently. They share one sub-task list:
      adding, renaming, reordering or deleting a sub-task in one does the same in the other, and
      each task ticks its own status per sub-task. A card shows a small link badge; hovering or
      clicking it names the linked task and opens it. A task is linked to at most one other task
- [x] Existing sub-tasks: when the chosen task has no sub-tasks, or neither has any, the link is
      made at once. When the chosen task already has sub-tasks (and this one does), a prompt
      offers **Merge**, **Overwrite** or **Cancel**. Merge combines both lists into one shared
      list, this task's sub-tasks first and then the chosen task's in their order. Overwrite
      deletes the chosen task's own sub-tasks and replaces them with this task's. Cancel changes
      nothing. The prompt previews both lists by title and the shared list each choice would
      leave (Merge or Overwrite, switchable), with the sub-tasks Overwrite deletes struck through. Statuses shown on greyed-out,
      read-only toggles. The chosen task is the destination: after Merge or Overwrite every
      sub-task on it is open (To do), while this task keeps the statuses of its own sub-tasks and
      receives the chosen task's as open copies If only the chosen task has sub-tasks, this task takes them with no prompt
- [x] Unlink: "Unlink sub-tasks" in the card menu and the task sheet (again matching) splits the
      pair, each task keeping its own copy of the list with its own status. Deleting or moving one
      task off the board unlinks it first; the other keeps its sub-tasks
- [x] Wherever tasks appear: filters judge each task on its own card, progress counts each task
      and sub-task once as today, promoting a sub-task of a linked task stays blocked until it is
      unlinked, and sub-task reordering (Phase 6.45) follows the shared list on both cards
- [x] Undo and audit: linking (with a merge or overwrite), unlinking and each shared edit are one
      undoable batch, with activity entries naming both tasks
- [x] Tests: the linking menu's scope per board, search and exclusion of
      already linked tasks; link with no, one-sided and two-sided sub-tasks; Merge order,
      Overwrite and Cancel; mirrored add, rename, reorder and delete with per-task ticks; unlink,
      delete and move of a linked task; the card menu and sheet matching; and undo of each step.
      API cases in `backend/tests/linkedSubtasks.test.ts`; the frontend
      has no component tests, so its pure logic is unit-tested and the menu, dialog, conflict prompt,
      badge and unlink were checked in the browser on the backlog (Overwrite, roadmap and My board
      not yet checked by hand)

**Deliverable**: Any task can be linked to another task on the same board from its menu or
sheet, sharing one sub-task list while staying a separate card, with Merge, Overwrite or Cancel
when both already have sub-tasks.

---

### Phase 6.8: The Archived page (short, between Phases 6.7 and 7)

Archived projects and tasks get a place of their own, from where they can be restored or deleted
for good. Projects were already archived (status `archived`); tasks had only Eliminate, which
deletes at once, so tasks gain an archive state.

- [x] Archive a task: **Archive task** in the card's "..." menu and in the task sheet (the two
      match; top-level tasks only, for editors). The task and its sub-tasks leave their board, the
      phase's progress, Pinned, search, the overview and reminders, and keep everything else
      (tags, owner, attachments). It is one undoable batch with an Undo toast. A linked task is
      unlinked first, as with Eliminate. Stored as `tasks.archived_at` (migration 006); every
      board, count and reminder query skips archived tasks
- [x] Archived page: a sidebar page, **Archived**, between Team and Settings, reached with `g`
      then `a`. It lists archived projects (name, when archived, task count) and archived tasks
      (where they lived, status, sub-tasks, owner, when archived), newest first. Archived
      projects' own tasks stay inside the project
- [x] Restore: puts a project back to Active, or a task back at the end of its phase with its
      sub-tasks. Anyone who can edit a task may restore it; restoring a project needs a project
      admin
- [x] Delete permanently: after a confirmation that says it cannot be undone. A project (with its
      phases, tasks and links) can only be deleted once archived, by a project admin or system
      admin. A task (with its sub-tasks) only once archived, by a project admin; on My board and
      the shared backlog, by whoever can edit it
- [x] Tests: `backend/tests/archive.test.ts` covers archive and restore (order, sub-tasks, off the
      board and the task list), double and sub-task archive, permanent delete of tasks and projects
      with their children, and the permission split; the shortcut chord is in
      `frontend/src/lib/shortcuts.test.ts`. The page, restore and delete were exercised in the
      browser against the dev server with a throwaway backlog task

**Deliverable**: Archived projects and tasks can be reviewed on one page, restored, or removed
permanently.

---

### Phase 6.9: The Profile page and the accent colour (short, between Phases 6.8 and 7)

The signed-in user's badge in the header becomes a link, and personal settings get a page of their
own, starting with the profile accent colour.

- [x] Profile page: `/profile`, opened by clicking the avatar-and-name badge at the right of the
      header; sign-out stays its own button there. An ✕ at the page's top-right corner, or Escape,
      takes the user back to where they came from (the roadmap if the page was opened directly).
      It is not a sidebar page, so the sidebar links and the `g` chord keys are unchanged
- [x] Profile accent colour: a swatch from the tag palette, saved straight to the account through
      `PATCH /api/auth/me` (`accentColor` in the shared `profileUpdateSchema`), with a Reset to the
      default indigo. Stored as `users.accent_color` (migration 007) — a `#rrggbb` hex, checked in
      the database; `UserDTO.accentColor` carries it to the app
- [x] Shown on the avatar: the disc is a light wash of the colour and the initial is that colour
      mixed toward the surface's ink — white in the dark theme, black in the light one — so every
      selectable colour stays legible in both themes; on the header badge and as a large preview
      on the page. A project-coloured header keeps its legibility override (`[data-accent-avatar]`
      in index.css). Buttons stay legible by picking their text with `contrastText` (`--on-accent`)
- [x] My board wears the accent: a personal canvas sets `projectColor` to the user's accent colour
      (the card header bands), and wraps the view in a `project-accent` scope — the mechanism the
      project focus view uses for its colour — so the selected card's glow, the task sheet's
      divider, primary buttons like Save, focus rings and form ticks all read in the accent too
      (the roadmap keeps each project's colour; the shared backlog stays untinted)
- [x] Tests: `backend/tests/auth.test.ts` covers the default, saving, per-user isolation and
      rejecting a non-hex; `frontend/src/lib/pageTab.test.ts` maps `/profile` to its own tab

**Deliverable**: a personal settings page exists, reached from the user's badge, and the profile
colour can be changed and is seen on the avatar at once.

---

### Phase 6.10: Email delivery: invitations and password reset (short, between Phases 6.9 and 7)

Until now an invitation is only a link the admin copies and sends by hand, and there is no way to
recover a password. This phase adds outbound email, used for both: invitations are emailed, and a
user's password can be reset through an emailed link. Email stays optional, so a deployment with
no mail server behaves as it does today. Users can also change their own password from the Profile
page, which needs no mail.

- [x] Mail service: `services/mailService.ts` with one transport-agnostic interface
      (`sendInvitation`, `sendPasswordReset`), implemented over SMTP with `nodemailer`. Tests and
      development swap in a recording transport. Mail is sent after the database transaction
      commits, never inside it, and the links it carries are never logged
- [x] Mail configuration: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SECURE`
      and `MAIL_FROM` in `config.ts`, `.env.example`, `docker-compose.yml` and
      `docker-compose.prod.yml`. All optional: with `SMTP_HOST` and `MAIL_FROM` unset, mail is
      disabled and the app keeps the copy-the-link behaviour; a half-set configuration stops the
      app at startup with a clear message. Links are built from `PUBLIC_URL`
- [x] Emailed invitations: `POST /api/invitations` emails the link to the invitee once the
      invitation is stored. The mail says who invited them, the role and when the link expires
      (7 days). The response gains `emailSent` (and `emailError` when it failed); a send failure
      never rolls back the invitation or blocks the admin, who still gets `inviteUrl` to copy
- [x] Resend: a Resend action on each pending invitation (Settings → Team) issues a new token,
      invalidates the old link and emails it again; the existing re-invite behaviour (a new
      invitation for the same address replaces the pending one) is kept. The raw token is never
      stored, so a resend always means a new link (`POST /api/invitations/:id/resend`; the
      original expiry is kept, and the mail names the link's real expiry date)
- [x] Settings invitation form: shows "Invitation sent to …" when `emailSent` is true and keeps
      the copy-link box when it is false or mail is disabled; `InvitationDTO` and the create
      response are extended in `@powerscape/shared` (the create/resend response
      `InvitationCreatedDTO` carries `emailSent`/`emailError`; the list row itself is unchanged)
- [x] Password reset by an admin: a "Send password reset" action on a user in Settings → Team
      (`POST /api/users/:id/password-reset`, system admin). It emails the user a reset link. When
      mail is disabled the admin is shown the link to pass on instead, as with invitations
- [x] Password reset by the user: a "Forgot password?" link on the login page opens a form for an
      email address (`POST /api/auth/password-reset`). The answer is always the same
      ("If that address has an account, we've sent a link"), whether or not the account exists,
      and takes the same time, so it never reveals which emails have accounts. Hidden while mail
      is disabled (`mailEnabled` on `GET /api/config` says whether this instance can mail)
- [x] Reset link: `/reset/:token` shows a new-password form (`POST /api/auth/password-reset/:token`)
      that applies the same password rules as registration (minimum length 12, common-password
      list). The token is random, stored only as a hash, single-use and expires after 1 hour;
      asking for another link invalidates earlier ones. A successful reset deletes all the user's
      sessions, signs them in nowhere and sends them to the login page
- [x] Change password from the Profile page: a "Change password" section on `/profile` with fields
      for the current password, the new password and a confirmation
      (`POST /api/auth/me/password`, signed-in user). The current password must be typed and
      verified first; a wrong one is refused with "Current password is incorrect" and counts
      towards the same per-account throttle as login. The new password follows the registration
      rules and must differ from the current one. On success the user's other sessions are
      deleted and the current one is kept, so they stay signed in on this device. It works with
      mail disabled, and accounts with no password (Phase 8's SSO-only users) don't see it
- [x] Reset storage: migration for a `password_resets` table (hashed token, user, expiry, used
      time), cleaned up by the existing expired-session purge. Per the pre-1.0 rule it is folded
      into the fresh 1.0 schema rather than shipped as an upgrade step
- [x] Abuse limits: the reset request endpoint is rate-limited per IP and per address (the same
      throttle as login), and a user gets at most one reset mail per few minutes. Accounts with
      no password (Phase 8's SSO-only users) are skipped without any visible difference
- [x] Mail content: plain-text and simple HTML bodies, an app-name subject, no tracking, and a
      note that the message can be ignored if it wasn't requested. A deployment guide section
      covers choosing a provider, SPF, DKIM and DMARC for the sender domain, and allowing the
      SMTP host through the network policy
- [x] Tests: `backend/tests/mail.test.ts` with a recording transport covers an invitation mailed,
      mail disabled, a failed send that still returns the invitation, resend invalidating the old
      token, and a half-set configuration being refused at startup; `auth.test.ts` covers a password
      change (wrong current password refused and throttled, new password rules, same password
      refused, other sessions deleted and the current one kept), an
      unknown address answering identically, a valid reset, an expired, reused and superseded
      token, the password rules, sessions being deleted, the rate limit, and the admin-triggered
      reset being refused to non-admins; the Settings and login forms cover both the sent and the
      copy-link states

**Deliverable**: with an SMTP server configured, invitations arrive by email and can be resent,
a signed-in user can change their own password from the Profile page after confirming the
current one, and a user who forgot their password can reset it from the login page or have an admin
send them a link; without one, everything still works through copied links.

*Implementation notes (2026-11-12).* `config.ts` exposes `loadMailSettings` / a `MailSettings` type;
the app's `Config.mail` is null when mail is off, and `loadMailSettings` throws for a half-set
configuration (only `SMTP_HOST`/`SMTP_PASSWORD`-without-user etc.), which `server.ts` catches and
refuses to start. `mailService.ts` is transport-agnostic (`MailTransport`); `smtpTransport` uses
nodemailer, `recordingTransport` and `disabledMailService` stand in for tests and mail-off
deployments. Reset tokens live in `password_resets` (folded into `001_init.sql`, so a pre-existing
development database must be rebuilt to pick it up); the expired-session purge clears them. The
forgot-password mail is sent after the response and an unknown address still spends a bcrypt
comparison, so the answer's timing is not an oracle. The Profile change-password card is hidden for
accounts where `UserDTO.hasPassword` is false (SSO-only, Phase 8). The reset request endpoint is
limited per IP by Fastify (as login) and per address by `ResetMailThrottle`. The invitation
create/resend endpoint and the admin password-reset endpoint report `emailSent` / `emailError`, and
the admin reset also returns `resetUrl` for hand-off when mail cannot go out.

---

### Phase 6.11: Visible horizontal scrollbars and a half-year zoom (short, between Phases 6.10 and 7)

Both gaps are about reading a roadmap you can't scroll sideways in: a lot of mice have a wheel that
scrolls vertically only, so a surface whose only sideways control is a horizontal wheel gesture is
hard to move, and the coarsest zoom (Quarter) still leaves a multi-year roadmap off-screen. This
phase gives every sideways scroller a scrollbar you can grab, and adds a half-year scale above
Quarter.

- [x] Visible horizontal scrollbar: every surface that scrolls sideways keeps a real, always-visible
       horizontal scrollbar rather than only the OS overlay that appears while you scroll and then
       hides — so someone with a two-button mouse, or no wheel at all, can grab the thumb and drag
       it. Covered are the roadmap canvas (`[data-timeline-scroll]` in `TimelineView.tsx`), the
       per-phase card strip in Vertical layout (`PhaseLane.tsx`, `overflow-x-auto`), and — my
       extension of the brief, since the same rule applies — the phase canvas's column scroller in
       Horizontal (`PhaseCanvas.tsx`), which My board shares. The shared backlog is horizontal-only
       (it pins `layout: "horizontal"`), so it gets the column-scroller case and has no row strips.
       Nothing else changes behaviour: no vertical bar is added where none is needed, and surfaces
       that fit are left alone.
- [x] One shared style for all of them: a `@layer components` utility in `styles/index.css`
       (e.g. `.h-scroll`) applied to those scrollers rather than per-component rules, using
       `scrollbar-width: thin` and `scrollbar-color` for Firefox and Chromium on Windows/Linux and a
       themed `::-webkit-scrollbar { height: 10px }` with track and thumb colours for Safari and
       Chromium on macOS, where this is what makes the bar persistent instead of an overlay. Both
       themes are legible (a `[data-theme="light"]` variant), the thumb has a visible hover and
       pressed state, and `prefers-reduced-motion` is respected (no smooth-scroll surprises).
- [x] It costs no layout: the bar sits in the scroller's own padding (`pb-3` on the Horizontal
       canvas, `pb-4` on the Vertical strip, the roadmap canvas's bottom edge), so nothing shifts
       when it appears and it never covers the roadmap's date ruler, the project-label column, the
       phase headers, the drop insertion lines or the task dock. A drag on the thumb is not a card
       drag and never starts a project move; the move lock is unaffected.
- [x] Keyboard and the existing ways still work: the roadmap canvas and a Vertical card strip are
       focusable and move sideways with Left/Right (and Page Up/Page Down on the canvas) without
       stealing focus from the cards, and the "Today" button, clicking a ruler band, `focusPhase`'s
       `scrollIntoView` and the drag-to-scroll near an edge behave as they do today.
- [x] Half-year zoom: a fourth option in the roadmap's Zoom pill, the coarsest of the four
       (week · month · quarter · half-year), so a two- or three-year roadmap fits on one screen.
       `Zoom` gains `"half"` in `frontend/src/lib/timelineScale.ts` and `PX_PER_DAY.half = 1.8`,
       chosen so a band is about the same width as a quarter's today (a quarter is 3.5 px/day and
       ≈320 px wide; a half-year at 1.8 px/day is ≈328 px). The pill keeps the shared
       `PILL_GROUP`/`PILL_ITEM` style, the `radiogroup` role and the existing wrap-on-narrow
       behaviour that AGENTS.md's header rules ask for, and is labelled "Half-year" — a small
       label map, since the pill currently renders the raw value through `capitalize` and "Half"
       reads badly.
- [x] Its ruler: major bands are half-years, labelled `H1 2026` / `H2 2026` on the Jan 1 and Jul 1
       boundaries, shaded alternately by the existing `bands()`; minor grid lines fall to the
       quarter starts labelled `Q1`–`Q4` (months would be ~54 px apart, unreadable here),
       and the "today" line and the project bars are drawn as at every other zoom. `computeRange`
       keeps its whole-month padding, and the bar's minimum width is unchanged so a two-week project
       is still grabbable at 1.8 px/day.
- [x] Behaviour around the new option: switching to or from Half-year keeps today in view as the
       other zoom changes do (the `useEffect` on `scale`), a project stays at the same dates across
       the switch, and the choice is not persisted — `zoom` stays session-only in `uiStore` like the
       other three, unlike the move lock.
- [x] Tests: extend `frontend/src/lib/timelineScale.test.ts` with the half-year ticks (major on Jan 1
       and Jul 1 labelled `H1`/`H2`, minor on quarter starts labelled `Q1`–`Q4`), the px-per-day
       ordering week > month > quarter > half, and `bands()` shading across a half-year boundary; a
       component test that the Zoom pill renders all four options in order, marks the selected one
       and switches scale on click. The scrollbars are visual and need a browser check on the
       roadmap and a project focus view and My board in both layouts and both themes: the bar is
       visible at rest, draggable, and covers nothing (still no `e2e/` suite, so this is manual).
       *(Done in `timelineScale.test.ts` and `ZoomPill.test.tsx`, including a range across a year
       boundary and bars keeping their dates across zoom switches. The scrollbar browser check
       moves to Phase 7's E2E suite.)*
       *(The automated cases are written and pass: `timelineScale.test.ts` gained the three half-year
       cases, and `ZoomPill.test.tsx` — the app's first component test, run in a jsdom environment
       with `@testing-library/react` (with `@testing-library/dom` and `jsdom`, now frontend
       devDependencies) — asserts the pill renders Week · Month · Quarter · Half-year in order,
       marks the selected one with `aria-checked`, and stores the click; 301 frontend tests pass.
       The scrollbars' browser check is still to be done by hand.)*

*Implementation notes (2026-11-12).* `.h-scroll` in `frontend/src/styles/index.css` (a
`@layer components` utility) sets `scrollbar-width: thin` and `scrollbar-color` — Firefox and
current Chromium, which draw a persistent standard bar once a colour is set — plus a 10 px
`::-webkit-scrollbar:horizontal` channel with a rounded 6 px thumb and hover and pressed states
(Safari and older Chromium on macOS, where those rules are what make the bar persistent instead
of an overlay). Colours read the theme's zinc variables, which light mode inverts, with a
`[data-theme="light"]` rule deepening the thumb; only `:horizontal` is styled, so no vertical bar
is added, and nothing sets `scroll-behavior`, so there is no smooth-scroll surprise for
`prefers-reduced-motion`. Applied to: `[data-timeline-scroll]` in `TimelineView.tsx`, which also
gains `pb-3`, `tabIndex={0}`, `role="region" aria-label="Roadmap timeline"`, and answers Left/Right
(a label column's width) and Page Up/Page Down (a screen of timeline) while the region itself —
never a bar or label inside it — has focus; the Horizontal branch of the phase canvas scroller in
`PhaseCanvas.tsx` (its `pb-3` hosts the bar); the Vertical card strip in `PhaseLane.tsx`
(focusable, Left/Right a card step, its `pb-4` hosts the bar); and the backlog grid wrapper — the
backlog builds its own scroller rather than reusing `PhaseCanvas`, so its sideways case is that
grid, which only overflows sideways on very narrow windows. The Zoom pill moved to its own
`ZoomPill.tsx` rendering `ZOOM_LEVELS`/`ZOOM_LABELS` from `timelineScale.ts` in place of the raw
value through `capitalize`; `Zoom` gained `"half"` at 1.8 px/day and `ticks()` breaks major bands
on the Jan 1 / Jul 1 boundaries (`H1 2026`) with minor lines at the quarter starts (`Q1`–`Q4`);
keep-today-in-view, bar dates and the session-only choice needed no change.

**Decisions (2026-11-12).** "Bi-annually" is taken as *twice a year* — half-year bands, coarser than
Quarter — rather than every two months or every two years, and the option is labelled "Half-year"
because "biannual" reads both ways in English. The visible bar is extended to the Horizontal column
scroller as well as the Vertical strips named in the brief. This plan has no §14 Decisions section,
so the entry is recorded here.

**Deliverable**: Anyone can scroll a roadmap or a board sideways by dragging a scrollbar that is
always there, without a horizontal wheel, and can zoom the roadmap out to half-year bands to see
years of projects at once.

---

### Phase 6.12: Search bar filters stay in the search bar (short, between Phases 6.11 and 7)

The search bar's filters narrow only the results the bar itself shows; picking one never changes
what a view displays. Filters add up — several members, tags, projects and phases can be active at
once — and each comes off individually.

- [x] Chips for the picker kinds: a member, tag, project or phase result can be filtered by. Each
      becomes a removable chip in the panel (with the tag's or project's colour), the chips of one
      kind combining with any (a task matching any selected member counts) and the kinds combining
      across (a task must match the members and the tags and the projects and the phases). The
      typed text combines with the chips too. The default list is tasks in scope — chips alone, with
      an empty box, list the tasks they match; a prefix asks for another kind instead, and an empty
      box with no filters shows nothing
- [x] Enter and clicks keep opening things: task, project and phase results navigate as before;
      member and tag results have no page, so they toggle their chip and the panel stays open.
      Picking a tag never filters a view, and a search filter never replaces a Kanban
      filter bar's own state
- [x] Tab on a highlighted member, tag, project or phase result toggles its chip (rows show the
      key, and "filtered" once on). The crumbs and Alt+0-3 switch scopes. Backtick takes off the filter applied last, like undoing the Tab,
      and works mid-typing; Backspace does the same with an empty box, and each chip's × takes it
      off; the picker groups stay listed while chips are on, so more can be added
- [x] Tag prefix: the search box asks for tags with `&urgent` (`#` is
      awkward to type on macOS keyboards); the panel's hint line, the box tooltip and the docs follow
- [x] Box emptied after a pick: applying a filter chip clears what was typed, its prefix included,
      so the next filter starts by typing its own prefix (`@`, `&`, `%` or `!`)
- [x] Chips clear when the panel closes: a search always starts fresh. Project and phase chips are
      hidden and ignored on the board and backlog scopes the way member chips always were on the
      board, and come back when the scope switches
- [x] API: GET /api/search takes `tags=`, `projects=` and `phases=` beside `owners=`, narrowing
      only the task results; the picker groups are returned unfiltered
- [x] Tests: the chip helpers, targets and scope rules in `search.test.ts`; the four filter params,
      their and/any combining and their scope rules in `personalBoard.test.ts`

**Deliverable**: Filtering in the search bar changes only the list under the search bar — many
members, tags, projects and phases at once, each removable — and every view keeps filtering by its
own controls alone.

---

### Phase 6.13: Email notifications (short, between Phases 6.12 and 7)

Notifications only reach people in the bell, so anyone not looking at the app misses them. This
phase lets every notification also go out by email through the Phase 6.10 mail service. It adds
an In-app and an Email switch per notification in Settings, and a master email switch on the
Profile page. It moves "Email notifications" out of §12's future extensions.

- [x] Two switches per row: each row of Settings > Notifications (still saved per user) gets an
      **In-app** and an **Email** switch side by side, replacing today's single checkbox, which
      becomes the In-app switch. The "Notify me before / after" hours apply to both channels. Each
      channel is independent: email is sent even when that row's In-app switch is off
- [x] Every notification can be emailed: besides today's five rows (Almost due, Due, Overdue
      (tasks, and phases of projects you manage), Assigned to me, Subscribed to a task), new rows
      cover the notifications that have no switch today. These are **Project started**,
      **Project completed**, **Project delayed** (auto-shift), **Phase can start**
      (`phase_unblocked`) and **Schedule conflict**. Each new row has both switches. Today's rows
      sit under a "Tasks" heading and the new ones under "Projects" *(nothing raises `project_schedule_conflict`
      yet, so its row has no effect until that notification is built)*
- [x] Master switch on the Profile page: one **Email notifications** switch. Off stops every
      email whatever the rows say, and the Email column in Settings is greyed out with "Email is
      off in your profile" and a link to it. On follows the rows. In-app notifications are never
      affected by it
- [x] Defaults on: for a user who has never changed anything, the master switch and every In-app
      and Email switch are on, the new milestone rows included. Users get emails as soon as the
      workspace has mail configured. Stored in `notification_settings` (per-row `email` flags,
      the new rows' in-app flags) and a new `email_notifications` user flag; missing keys
      resolve to on
- [x] Sent immediately: one email per notification, sent when the notification is raised (by a
      request or the reminder job), to the recipient's account address, after the transaction
      that raises it commits. Recipients are exactly the in-app recipients. A failed send is
      logged and not retried, and it never blocks or undoes the in-app notification. Deactivated
      users get nothing. With several replicas, only the process that raises a notification sends
      it, so nothing is mailed twice
- [x] Mail content: subject is the notification's title ("“Build” is overdue"), the body its
      detail line plus a link to the same place the bell opens (`PUBLIC_URL` + the in-app
      target). A footer links to Settings > Notifications to change what is emailed. Plain text and
      simple HTML, no tracking, as Phase 6.10's mails
- [x] No mail configured: when SMTP isn't set up (Phase 6.10), nothing is sent. The Email
      switches and the Profile master switch are shown disabled with "Email isn't set up for
      this workspace". The API tells the client whether mail is configured
- [x] Tests: settings default to all on and resolve missing keys to on; each row's In-app and
      Email switches are honoured independently for every notification type, milestones
      included; the master switch off sends no email and leaves in-app alone; one email per
      notification to exactly the in-app recipients, with the right subject and link; a failed
      send logs and keeps the in-app notification; a rolled-back action sends nothing; nothing is
      sent without mail configured, and the client is told so; the Settings rows and the Profile
      switch render, save, and grey out with the master off or no mail

**Deliverable**: Every notification can reach people by email as well as in the bell. Each user
chooses per notification with In-app and Email switches in Settings, and can turn all email off
from their Profile.

---

### Phase 6.14: Dragging tasks into and out of sub-tasks (short, between Phases 6.13 and 7)

Tasks and sub-tasks could only be converted one way, with "Make this a task" placing the promoted
sub-task after its parent, and sub-task rows could only be dragged within their own list (Phase
6.45). This phase lets a card be dropped into another card's sub-task list to become a sub-task,
and a sub-task row be dragged out onto a phase (or the backlog grid) to become a task there, on
the roadmap's focus view, the backlog and My board alike.

- [x] Task into sub-task: a card dropped on another card's sub-task area (any card of the same
      board, in any phase) becomes a sub-task of it at the slot under the pointer, with the usual
      drop line; a card with no sub-tasks (or folded ones) highlights and takes it at the end. It
      moves into its new parent's phase. A drop the card can't take (itself, a linked card) passes
      through, so a card dragged over its own sub-tasks still just moves
- [x] What it loses: In progress and Review become To do (Done stays Done), and its reminder, pin
      and own sub-tasks are dropped (sub-tasks are one level deep, so its sub-tasks are deleted).
      A confirmation lists exactly what will be lost before it happens; a task that loses
      nothing is converted straight away. It keeps its title, description, owner, tags and
      subscriber overrides. A Done parent that gains an open sub-task falls back to Review
- [x] Sub-task out to a task: a sub-task row dragged between cards of a phase (or onto the
      backlog grid) is promoted there, at that slot, instead of after its former parent
- [x] Sub-task to another task: a sub-task row dropped in another card's sub-task list moves
      there as it is;
      within its own list it is still reordered
- [x] Linked tasks: a linked card, and a sub-task mirrored in a linked partner's list, can't be
      nested or dragged out until unlinked (the drop is refused and the menu entries hidden).
      Nesting into a linked card mirrors the new sub-task into its partner's list, as adding one
      does
- [x] Menu and sheet: **Make sub-task of…** in a card's "..." menu and its task sheet, and
      **Move to another task…** in a sub-task's menu and sheet, open a searchable picker of the
      board's other top-level tasks (phase and sub-task count under each). This is the
      keyboard-accessible counterpart of the drags
- [x] One undoable batch each, with an Undo toast (`POST /api/tasks/:id/nest`, and
      `POST /api/tasks/:id/promote` with an optional `phaseId` and `orderIndex`)
- [x] Tests: nesting at a slot and appending, following the parent's phase, dropped status,
      reminder, pin and sub-tasks, Done kept and a Done parent reopened, moving a sub-task between
      lists, one undo restoring everything, mirroring into a linked parent, the refusals and
      editor access; promoting at a slot of the same or another phase; the client's nesting rules
      and confirmation text

**Deliverable**: Tasks and sub-tasks convert both ways by dragging, with a picker as the keyboard
fallback and a warning before anything is lost.

---

### Phase 6.15: Activity logs for tasks and projects (short, between Phases 6.14 and 7)

Every change is already written to `audit_log` for undo, but nobody can see that history. This
phase shows it as a read-only activity log at the bottom of a task's expanded view and of a
project's Details tab, so people can see who changed what and when.

- [x] Task activity: an **Activity** section at the bottom of the task sheet (the task's expanded
      view, `TaskSheet.tsx`), below everything else, collapsed by default. Its header shows the
      entry count and the latest change ("Activity · 12 · Sam moved it to Review 2h ago"); opening
      it lists entries newest first. Each entry is the person's avatar and name, a one-line
      sentence and a relative time with the exact time on hover. Whether it is open is
      remembered per user for the session, not per task. Sub-tasks get the same section in their
      own sheet
- [x] What a task logs: every change, each as its own sentence — created (and where), status,
      owner, start and due dates (old → new), phase and order moves (including between projects,
      the backlog and My board), tags added or removed, pinned or unpinned, reminder set or
      cleared, title and description edits (shown as "edited the title" / "edited the
      description", no diff), sub-tasks added, completed, reopened, reordered, nested and
      promoted (Phase 6.14), links made and removed, subscriber overrides, attachments, and
      archive and restore. Changes made for the task by the system (an auto-shift moving its
      dates, a reopened sub-task reopening it) name the action that caused them ("moved by
      Sam's shift of *Build*"). A sub-task's changes show in its own log and, as one summary
      line, in its parent's ("Sam completed sub-task *Write tests*")
- [x] Project activity: an **Activity** section at the bottom of the project's Details tab
      (`ProjectDetail.tsx`), laid out like the task's, open by default there since the tab is
      the project's details. It lists project-level changes — created, details (name,
      description, colour), status, dates and auto-shifts (with how many projects moved), pin
      state, members and roles, subscribers, project dependencies — and phase events: added,
      renamed, described, reordered, moved, dated, dependencies added or removed, unblocked, and
      removed. Task changes stay in each task's own log; an **Include tasks** switch adds them to
      the project feed, each line naming its task as a link that opens its sheet
- [x] Undone actions: an entry whose action was later undone stays in place, struck through and
      greyed, with "undone by Alex 5m ago". The undo itself is not a separate entry. Recorded by
      a new `audit_log.undone_by_batch` column (set on the original rows when their batch is
      undone); grouping and coalescing within a batch (`writeAudit`) are unchanged
- [x] One action, one entry: rows from one batch that touch the same task or project read as one
      entry ("Sam moved *Build* to Review and changed its due date to 14 Dec"), so a drag or a
      multi-field save doesn't spread over several lines
- [x] Gaps filled: any change listed above that doesn't yet write an `audit_log` row (for example
      tags, pins, reminders, links, attachments or members, if missing) starts writing one, so the
      log is complete from this phase on. Existing history shows too, as far back as the audit
      log goes; entries for deleted users show "Former member"
- [x] Who sees it: anyone who can see the task or project (viewers, subscribers, the owner of a
      My board task) sees its full log; there are no extra permissions. Archived tasks and
      projects keep their log, and restoring them shows it again
- [x] Read only: no comments, edits or deletes of entries; comments may come later as their own
      phase. Undo stays the toast's job; the log has no Undo button
- [x] Endpoints and paging: `GET /api/tasks/:id/activity` and `GET /api/projects/:id/activity`
      (`?includeTasks=1`) return entries already turned into display records (actor, kind, the
      changed fields' old and new values, undone state), newest first, 30 at a time with a
      **Show older** button; access checks match reading the task or project. The current
      `GET /api/audit` stays for undo's own use
- [x] Tests: each listed change writes an entry and reads back as the right sentence; a batch
      reads as one entry; an undone action is marked and keeps its place; system changes name
      their cause; a sub-task's change appears in its own log and as a summary in the parent's;
      the project log excludes task events unless asked; paging; access (a non-member is refused,
      a viewer and a subscriber can read); the section is collapsed by default on the task sheet,
      open on the Details tab, and remembers its state for the session

**Decisions (2026-11-12).** Agreed with the user: a task logs every change, with title and
description edits named but not diffed; the project log covers the project and its phases, with
tasks behind a switch; undone actions stay, marked as undone; the log is read-only, with no
comments. Assumed on the user's behalf: the project log is open by default on the Details tab
(the task log is collapsed, as asked); entries are 30 per page; older history from before this
phase is shown where the audit log has it. This plan has no §14 Decisions section, so the entry
is recorded here.

**Decisions (2026-11-13, built).** Made while building, on the user's behalf:
- *Schema*: migration 008 adds `audit_log.undone_by_batch` and `audit_log.undoes_batch`. An undo
  tags its own rows with `undoes_batch` (so they never show) and marks the original action's rows
  `undone_by_batch`; a redo clears it again. Undo batches from before this phase can't be told
  apart and show as ordinary entries. Compatible with a later nullable `audit_log.api_key_id`.
- *New audit rows*: `member_added` / `member_updated` / `member_removed` (entity
  `project_member`) and `attachment_added`, none undoable, written in their own batch. Every task
  write already went through `saveTask`. Tag snapshots now carry names and colours, and
  `project_start_extended` carries the end date. Nothing in the app removes attachments yet.
- *Display records*: built from the audit rows with no extra columns. A batch's primary action
  (the one any `cause` names) is chosen by rank — a phase deletion, a link, then the earliest
  ordinary row before clean-up, order-only and bookkeeping rows. Reorders show only when they are
  the action itself, so siblings renumbered by a drag get no entry. Tasks have no start date: the
  reminder is the due date. A sub-task moved to another parent reads as removed in the old
  parent's log. With Include tasks on, the project feed lists each task's own entries without the
  parents' sub-task summary lines.
- *Wording* (`activityText.ts` in shared, used by the UI and the backend tests): the action that
  caused a system change is the sentence's doer ("Sam's shift of *Build* changed its due date
  …"), keeping the actor first; done reads "completed it", leaving done "reopened it as …";
  dates read "14 Dec"; relative times use the bell's format. Status and role labels moved into
  shared so the app and the log use the same words.
- *UI*: the open states (task log collapsed, Details open) and the Include tasks switch live in
  the UI store per signed-in user, in memory only (one browser session). The header always
  fetches the first page, since it shows the count and the latest change. Paging uses an opaque
  cursor (`?before=`).

**Deliverable**: Every task and project has a readable history of who changed what and when, at
the bottom of the task sheet (collapsed) and of the project's Details tab, with undone actions
marked.

---

### Phase 6.16: MCP server and personal API keys (between Phases 6.15 and 7)

Powerscape can only be used through its own web app. This phase adds an MCP (Model Context
Protocol) server so an AI assistant or other MCP client can read and work with Powerscape on a
user's behalf, signed in with a personal API key the user creates on their Profile page. A key
can do what its user can do in the app, minus admin-level actions and anything that deletes:
tasks can be archived through MCP, never deleted.

- [x] Personal API keys: an **API keys** section on the Profile page lists the user's keys (name,
      the first characters of the key, created, last used, expiry) with **Create key** and
      **Revoke**. Creating asks for a name, an expiry (30, 90 or 365 days, or never; default
      90) and an optional **Read only** switch, then shows the full key once with a Copy button
      and the MCP endpoint URL; it can't be shown again. Keys are random 256-bit tokens with a
      `psk_` prefix, stored hashed like sessions. Each user manages only their own keys (at most
      20 active), and only from a signed-in browser session, never with a key. A system admin can
      revoke a user's keys from Team, as with sessions. Stored in a new `api_keys` table (`id`,
      `user_id`, `name`, `prefix`, `token_hash`, `read_only`, `created_at`, `last_used_at`,
      `expires_at`, `revoked_at`); endpoints `GET`/`POST /api/auth/me/api-keys` and
      `DELETE /api/auth/me/api-keys/:id` (revokes, keeping the row for the audit trail).
      *Migration `009_api_keys.sql`, `apiKeyService.ts`, the three endpoints and the admin's
      `DELETE /api/users/:id/api-keys`; the Profile's `ApiKeysSection.tsx` and Team's revoke.*
- [x] Key authentication: `Authorization: Bearer psk_...` is accepted only on the MCP endpoint,
      not on the REST API, and never sets a session cookie. A revoked, expired or unknown key, or
      one whose user is deactivated, gets 401. Permissions are read from the database on every
      call (§7.4), so role and membership changes apply at once. Calls are rate-limited per key,
      and `last_used_at` is updated at most once a minute.
      *`authenticateApiKey` and `API_KEY_RATE_LIMIT` (`middleware/apiKeyAuth.ts`) guard
      `POST /mcp`, which ignores the session cookie (a browser session alone gets 401, with
      `WWW-Authenticate: Bearer`); every tool call runs inside `runWithApiKey`
      (`services/requestContext.ts`), so audit rows record the key as `audit_log.api_key_id`.*
- [x] MCP endpoint: `POST /mcp` on the same server and port, using MCP's Streamable HTTP
      transport (stateless, JSON responses; no SSE stream needed), so it works behind the same
      Docker image and `PUBLIC_URL`. It exposes tools only, each with a JSON Schema built from
      the shared Zod schemas and a one-line description, and each a thin wrapper over the same
      service code the REST routes use, so validation, undo batches, auto-shift, notifications
      and emails behave exactly as in the app
      *Hand-rolled JSON-RPC 2.0 in `backend/src/mcp/` (`server.ts` the route, `protocol.ts`
      `initialize`/`ping`/`tools/list`/`tools/call` and batches, `registry.ts` the tool registry,
      `tools.ts` the list of tools). Protocol versions 2025-11-25, 2025-06-18, 2025-03-26 and
      2024-11-05; notifications get 202, `GET` and `DELETE /mcp` 405. A refusal (the app's
      `HttpError`) is an `isError` result with the app's message; anything unexpected is logged
      and reported as "Something went wrong".*
- [x] Same permissions as the user: every tool runs as the key's user and sees and changes only
      what that user can in the app (§4.1 Access rules: viewer, editor, project admin,
      subscriber, their own personal board, the shared backlog). A read-only key gets only the
      read tools. Nothing a key reaches is wider than its user's access, and a refused action
      returns the same message the app would show
      *Every tool calls the app's own service as the key's user (`tests/mcpTools.test.ts`,
      `tests/mcpWrite.test.ts`); a read-only key neither lists nor runs any write tool.*
- [x] No admin-level actions, even for admins: the MCP server has no tools for managing users,
      invitations, password resets, workspace settings or SSO, for managing a project's members,
      or for managing API keys, whatever the user's system or project role. It deletes nothing:
      no permanent delete of tasks, sub-tasks, phases or projects, no Eliminate, and no undo
      (which can delete what an action created). Tasks and projects are **archived** instead and
      can be restored, with the app's rules (top-level tasks for editors; projects for project
      admins). Removing a link between things (a tag from a task, a dependency, a subscriber
      override, an owner) is an edit and is allowed
      *`tests/mcpTools.test.ts` checks a system admin's `tools/list` against a denylist of names
      and patterns; `archive_task`, `restore_task`, `archive_project` and `restore_project` use the
      Archived page's services.*
- [x] Read tools: the signed-in user (`whoami`), projects (list with filters, and detail),
      phases with dates, progress, blocked state and dependencies, tasks (by project, phase,
      owner, tag or due status, with sub-tasks, tags, owner, dates and status), a single task,
      My board, the shared backlog, Pinned, the schedule calendar's items for a date range,
      search (the same as the Search HUD, with its scopes and filters), tags, project members and
      subscribers, notifications and the Archived page's lists. Lists are paged, and results use
      ids and names so a client can follow up
      *`backend/src/mcp/readTools.ts`: `whoami`, `list_projects`, `get_project`, `list_phases`,
      `list_tasks`, `get_task`, `get_my_board`, `get_backlog`, `list_pinned_tasks`,
      `list_schedule` (projects and phases overlapping the range, and task reminders in it),
      `search` (the Search HUD's own `GET /api/search` service), `list_tags`,
      `list_project_members`, `list_project_subscribers`, `list_task_subscribers`,
      `list_notifications` and `list_archived`. Project detail and member listing moved from the
      routes into `getProjectDetail` and `listProjectMembers` (`projectService.ts`), which both
      use.*
- [x] Activity logs: read tools for a task's and a project's activity log (Phase 6.15), backed by
      the same `GET /api/tasks/:id/activity` and `GET /api/projects/:id/activity` services. They
      return the same entries the app shows (actor, kind, the changed fields' old and new
      values, the batch, undone state and source), newest first and paged, with the project
      log's **Include tasks** option and an optional since/until date range. Access matches
      reading the task or project; a read-only key can use them. Entries for archived tasks and
      projects stay readable, as their logs do in the app
      *`get_task_activity` and `get_project_activity`, each entry with its sentence as `text`.
      The since/until range is in the services, so the REST logs take `?since=&until=` too (a
      `YYYY-MM-DD` date is a whole UTC day, or an ISO timestamp).*
- [x] Write tools: create and update projects; create, rename, reorder and move phases and add
      or remove phase dependencies; create and update tasks and sub-tasks (title, description,
      status, dates, owner, phase, order, reminder, pin), nest and promote them (Phase 6.14),
      set tags, link and unlink tasks, add and remove project dependencies, subscribers and task
      subscriber overrides; archive and restore tasks and projects; mark notifications read.
      Moves that can auto-shift other projects or phases come as a preview tool and an apply
      tool, and the apply is refused while the preview's conflicts remain, as in the app
      *`backend/src/mcp/writeTools.ts` (projects, phases, notifications) and `taskWriteTools.ts`:
      `create_project`, `update_project`, `archive_project`, `restore_project`,
      `preview_project_move`/`apply_project_move`, `add_project_dependency`,
      `remove_project_dependency`, `set_project_subscriber`, `remove_project_subscriber`,
      `create_phase`, `update_phase`, `reorder_phases`, `preview_phase_move`/`apply_phase_move`,
      `add_phase_dependency`, `remove_phase_dependency`, `create_task`, `update_task`,
      `update_tasks` (one change to several tasks), `nest_task`, `promote_task`, `set_task_tags`,
      `link_tasks`, `unlink_tasks`, `set_task_subscriber`, `remove_task_subscriber`,
      `archive_task`, `restore_task` and `mark_notifications_read`, each over the REST route's
      service. Project move previews find the shifted reminders by running the apply and rolling
      it back (`dryRun`); phase move previews use the app's own dry run.*
- [x] Project and phase dates only for owners and admins: through MCP, only the project's owner,
      a project admin or a system admin can change a project's or a phase's start or end date.
      This covers every tool that would change one, directly or through auto-shift: updating
      dates, moving a project or phase, creating a phase (which sets its dates) and adding a
      phase or project dependency that would shift dates. An editor can still call the preview
      tools and sees the same summary, but the apply is refused with a message naming who can
      make the change. Everything else an editor can do stays available, and in the app editors
      keep date edits as before (§4.1); this is a limit on MCP only. Task reminders are not
      project or phase dates: a user can set, change and clear the reminder on tasks they own
      (including on My board) without this rule or the approval below, and reminders moved by a
      permitted date change shift as in the app
      *`mcp/dateRules.ts`, enforced in `mcp/guard.ts`: every write runs in one transaction and the
      audit rows it wrote show any project or phase date it changed; unless the user is the
      project's owner, a project admin or a system admin, it rolls back with a 403 naming the
      owner. Previews report `canApply` and who can apply. The explicit `actualEndDate` counts too.*
- [x] Other users' tasks need a separate approval: a write tool call that would change any task
      or sub-task owned by another user (any field, its tags, links, nesting, subscriber
      overrides, archiving or restoring it, or reassigning its owner) is never applied on the
      first call. It changes nothing and returns a summary instead: the affected tasks grouped by
      owner (a count plus the first few titles per owner, so a bulk change reads as one summary,
      not one approval per task), what would change, and a `confirmation` token. The agent must
      show the summary to the user and wait for their reply; only a second call carrying the token
      applies the change. Every write tool's description says this, and that an approval given up
      front ("change Sam's tasks, no need to ask") does not count: the user approves the summary
      as a second step, never in the same prompt that asked for the change. The token is
      single-use, belongs to the key, expires after 10 minutes, and is tied to the exact change
      and set of tasks; if the call or the tasks' owners differ when it's used, it's refused and
      a fresh summary returned. Tasks the key's user owns and unowned tasks need no approval.
      Moves that only shift another user's task as a side effect (auto-shifting a phase or
      project) are not covered; the preview tool lists those tasks and their owners so the agent
      can mention them. This guards against accidents, not abuse: the server can't see the user's
      replies, so the user's access (above) stays the real limit
      *`mcp/approval.ts` and `mcp/guard.ts`: the call runs for real inside a transaction; the tasks
      it names plus every task row its audit rows changed (not new tasks, not neighbours only
      renumbered) that another user owns need a token, else it rolls back and returns the summary.
      Tokens live hashed in `mcp_confirmations` (migration `010_mcp_confirmations.sql`), bound to
      the key and a hash of the tool, its arguments and the affected tasks with their owners, and
      are used up in the same transaction as the change. The server's `initialize` instructions
      and every write tool's description state the rule.*
- [x] Attributed and auditable: every change is recorded in the audit log as the key's user, with
      the key stored on the rows (a new nullable `audit_log.api_key_id`), and shows in the
      activity logs (Phase 6.15): in the app's task and project logs every such entry carries
      an MCP badge whose tooltip (on hover or keyboard focus) names the key ("Made through MCP
      with the key “Claude desktop”"), and plain-text sentences (the log's collapsed header,
      the MCP activity tools) end "via *key name*" (e.g. "Sam moved it to Review via
      “Claude desktop”"). A revoked key's
      entries keep its name. MCP changes can be undone from the app with the usual Undo where the
      app offers it. Notifications and emails raised by MCP changes are the same as for the app
      *Every tool call runs inside `runWithApiKey`, so `audit_log.api_key_id` names the key and the
      activity entries carry `viaKey` (`McpBadge` in `ActivitySection.tsx`; the sentence drops its
      via text with `omitVia`); the write tools use the app's services, so their batches
      undo from the app and they notify as the app does (`tests/mcpWrite.test.ts`).*
- [x] Setup help: under the API keys list, a short how-to with the endpoint URL and a copyable
      MCP client config snippet (URL plus `Authorization` header); the README and Phase 7's
      API docs describe the tools
      *`ApiKeysSection.tsx`'s how-to; the README's "MCP server" section lists every tool and the
      rules, for Phase 7's API docs to build on.*
- [x] Tests: creating, listing and revoking keys, the key shown only once and stored hashed,
      the 20-key limit, keys managed only from a session; 401 for revoked, expired, unknown and
      deactivated-user keys and for a key used on the REST API; read-only keys refused every
      write tool; each tool limited to the user's access (viewer refused writes, a non-member
      sees nothing of a project, another user's board is invisible); no user, invitation,
      member, key, delete or undo tool exists, even for a system admin; archive and restore
      through MCP; move apply refused while conflicts remain; audit entries record the key and
      the activity logs show "via *key name*", also after the key is revoked; the activity tools
      return the app's entries (undone state, paging, Include tasks, date range) and refuse a
      task or project the user can't read; a write to another user's task or sub-task returns
      a summary grouped by owner and changes nothing; the token applies it once, and is refused
      when reused, expired, from another key, or used for a different change or after an owner
      changed; own and unowned tasks need no approval; an editor's project or phase date change,
      move, phase creation or date-shifting dependency refused (previews allowed) and the owner's,
      project admin's and system admin's accepted, while the same editor sets and clears
      reminders on their own tasks; move previews list other users' shifted tasks; the Profile
      section creates, copies and revokes keys
      *`tests/apiKeys.test.ts`, `mcp.test.ts`, `mcpTools.test.ts`, `mcpWrite.test.ts`,
      `mcpWriteApproval.test.ts` and `ApiKeysSection.test.tsx`.*

**Decisions (2026-11-12).** Taken on the user's behalf, to correct if wrong: keys belong to one
user and carry their permissions, with an optional read-only switch rather than finer scopes;
"admin-level" covers everything only a system admin or project admin can do to people
(users, invitations, members, settings, keys) plus every permanent delete, Eliminate and undo,
while other project-admin actions (project dependencies, subscribers, restoring a project) stay
available because they are part of working with projects; the server is built into the backend
over Streamable HTTP rather than shipped as a separate local stdio process; keys default to a
90-day expiry. This plan has no §14 Decisions section, so the entry is recorded here.
*(2026-11-13: changes to another user's tasks need the user's approval as a separate second step:
the first call returns a summary grouped by owner and a confirmation token, and only a second call
with the token applies it. Enforced by the token and the tool descriptions rather than MCP
elicitation, which the stateless transport doesn't support.)*
*(2026-11-13: through MCP, project and phase start and end dates can only be changed by the
project owner, a project admin or a system admin; editors keep date edits in the app. Users can
change reminders on their own tasks.)*
*(2026-11-13: moved after the activity logs, now Phase 6.15, so MCP can read them and its changes
appear in them as "via *key name*".)*

**Deliverable**: A user can create a personal API key on their Profile page and connect an MCP
client to Powerscape, which can then read everything they can see, including task and project
activity logs, and make the same changes they could in the app, archiving instead of deleting,
with no admin actions, project and phase dates changed only by owners and admins, and other
users' tasks changed only after the user approves a summary of the change.

---

### Phase 6.17: Task comments and mentions (between Phases 6.16 and 7)

Tasks have a description and an activity log, but no way to talk about the work. This phase adds
comments to tasks and sub-tasks, lets a comment @mention people so they are told through the bell
and by email, and marks cards whose comments you haven't read with a small red dot.

- [x] Comments section: a **Comments** section in the task sheet (`TaskSheet.tsx`), directly above
      the **Activity** section (Phase 6.15), open by default. Its header shows the count
      ("Comments · 4"); comments are listed oldest first, each with the author's avatar and name,
      the text, and a relative time with the exact time on hover. A composer at the bottom of the
      list posts with the Post button or Cmd/Ctrl+Enter; Escape clears it. Sub-tasks get the same
      section in their own sheet; their comments stay on the sub-task and don't show in the parent
- [x] Comment text: plain text up to 5,000 characters, keeping line breaks, with URLs turned into
      links; no Markdown or attachments. Long threads show the latest 30 with **Show older**
- [x] Mentions: typing `@` in the composer opens a picker of the people who can see the task
      (project members and the task's effective subscribers; for a backlog task, every active
      user), filtered as you type and chosen with the arrow keys and Enter or a click. A mention
      reads as a chip with the person's name, stored as their user id so a later rename shows the
      new name; a deleted user's mention reads "Former member". People who can't see the task
      aren't offered, and a My board task, which only its owner sees, offers nobody
- [x] Edit and delete: authors can edit their own comments (shown "(edited)" with the edit time on
      hover) and delete them after a confirm; a project admin or system admin can delete anyone's.
      A deleted comment leaves "Comment deleted" in its place and keeps no text. Comments aren't
      undoable and aren't entries in the activity log; the Comments section is their record
- [x] Who can comment: anyone who can see the task, viewers and subscribers included, since a
      comment doesn't change the task. Archived tasks keep their comments, read only, with no
      composer; restoring the task brings the composer back
- [x] Mention notifications: a new `comment_mention` notification ("Sam mentioned you on
      “Build”", the comment's first line as its detail) to each person mentioned, never to the
      author, raised when the comment is posted. Editing a comment notifies only people newly
      mentioned by the edit; deleting it removes nothing already sent. Clicking it in the bell (or
      the email's link) opens the task sheet scrolled to the comment, briefly highlighted. Settings
      > Notifications gets a **Mentioned in a comment** row under "Tasks" with In-app and Email
      switches (Phase 6.13), both on by default and following the Profile master email switch
- [x] Unread comments: a comment is unread for you when someone else wrote it after you last
      opened that task's sheet. Opening the sheet marks all its comments read for you (a per-user,
      per-task read marker), and a mention notification is marked read with it. Comments written
      before you could see the task (before you joined the project or were subscribed) count as
      read, so joining a project doesn't light up every card
- [x] Red dot on cards: a card with unread comments shows a small red dot (about 6 px) just before
      its title, and a sub-task row with unread comments shows one before its own title; a
      sub-task's unread comments don't put a dot on its parent. It appears wherever task cards and
      sub-task rows are shown: a project's focus view, the backlog, My board and the pinned dock.
      The dot has an "Unread comments" label for screen readers and as a tooltip, so it never
      relies on colour alone
- [x] Red accent colours: the dot carries a thin ring in the card's surface colour so it stands
      off any background. When the colour around it is red — the user's accent colour on My
      board (Phase 6.9) or the project's colour elsewhere, when its hue is within about 25° of red
      (the palette's red `#ef4444`, rose `#f43f5e` and pink `#ec4899`) — the dot swaps to the
      theme's ink (white in the dark theme, near-black in the light one) with a red ring instead,
      so it is never lost against a red header band, glow or focus ring
- [x] Comment from the card: a **Comment…** entry in the task card's "..." menu (`TaskRow.tsx`)
      opens the task sheet with the composer focused; the sheet always has the composer, so the
      context-menu rule holds
- [x] Endpoints: `GET /api/tasks/:id/comments` (paged, `?before=`), `POST /api/tasks/:id/comments`
      (`body`, mentions parsed server-side from the stored tokens), `PATCH` and `DELETE
      /api/comments/:id`, and `POST /api/tasks/:id/comments/read`; access checks match reading the
      task. Task DTOs gain `commentCount` and `hasUnreadComments` for the current user. Stored in
      new `task_comments` (author, body, edited and deleted times), `comment_mentions` and
      `task_comment_reads` tables in one new migration
- [x] MCP: `list_task_comments` and `add_task_comment` tools (mentions by `userId`, limited to
      people who can see the task), so a key can read and post comments as its user; comments
      posted through MCP carry the "via *key name*" badge. No edit or delete tools, matching the
      no-deletes rule of Phase 6.16
- [x] Tests: posting, listing, paging and the oldest-first order; length limit and URL linking;
      the mention picker offers exactly the people who can see the task (members, subscribers,
      everyone for the backlog, nobody on My board); a mention notifies only the mentioned, never
      the author, honours the In-app and Email switches and the master switch, and an edit
      notifies only new mentions; edit and delete permissions for the author and admins, and the
      deleted placeholder; archived tasks are read only; read markers, unread state per user,
      older comments counting as read for new members, and opening the sheet clearing it; the dot
      renders in every card view and on sub-task rows, not on parents, with its label; the
      red-accent swap for red, rose and pink accents and project colours in both themes; the
      **Comment…** menu entry focuses the composer; the MCP tools and their access checks

**Decisions (2026-11-13).** Asked for by the user: comments with @mentions on tasks, notified in
the bell and by email, listed just above the activity log, and a red unread dot before a card's
title that stays visible with a red accent colour. Assumed on the user's behalf, to correct if
wrong: only mentions notify (the owner and subscribers aren't told of every comment); viewers and
subscribers can comment; comments are plain text with mention chips and links, no Markdown;
sub-tasks have their own comments and dots, not rolled up to the parent; opening the sheet marks
its comments read; comments from before you could see a task count as read; a red accent turns
the dot to the theme's ink with a red ring; deleted comments leave a placeholder; comments aren't
in the activity log and can't be undone; MCP can list and add comments but not edit or delete
them. This plan has no §14 Decisions section, so the entry is recorded here.

**Implementation notes (2026-11-13).**
- *Storage*: migration `011_task_comments.sql`. Mentions are stored in the body as `@[user:<id>]`
  tokens; the helpers that parse and render them are in `packages/shared/src/comments.ts`. The
  migration also adds `created_at` to `project_members` and `subscribers`; existing rows get the
  migration time as their join date.
- *Seen-since*: you can see a task from the earliest of your membership, your project
  subscription or (for a system admin) your account's creation. A backlog task counts from your
  account's creation. Comments posted before then count as read.
- *Deleting a task* deletes its comments, so undoing the delete doesn't bring them back.
- *Mentions in the composer*: the composer shows "@Name" and converts picked names to tokens on
  post. The picker opens on an `@` at the start of the text or after a space, so email addresses
  don't trigger it.
- *Escape in the composer*: with text, Escape clears the composer; when it is empty, Escape
  closes the sheet.
- *Red dot*: a colour counts as red when its hue is within 25° of 350°. This catches red, rose
  and pink but not orange. The pinned dock always uses the ink tone because of its red glow.
- *Comment… in the menu*: the entry appears only where the "..." menu does, which needs edit
  rights; viewers comment from the sheet.
- *MCP*: the `get_task` and `list_tasks` results don't include the comment fields.

**Deliverable**: People can discuss a task in comments just above its activity log, @mention
anyone who can see it so they are told in the bell and by email, and spot cards with comments
they haven't read by a red dot before the title that stays visible even with a red accent.

### Phase 6.18: Sub-task comments on the parent and task references (short, between Phases 6.17 and 7)

Phase 6.17 kept a sub-task's comments and unread dot to the sub-task itself, so a conversation
on a sub-task was easy to miss, especially with the card's sub-task list folded. This phase rolls
sub-task comments up to the parent's sheet and dot, and lets a comment point at another task with
a `!!` reference, the way `@` points at a person. It replaces 6.17's "comments stay on the
sub-task and don't show in the parent" and "a sub-task's unread comments don't put a dot on its
parent".

- [x] Parent dot: a task card's dot before its title also shows when any of its sub-tasks has
      unread comments, not only when the task itself does, so it shows with the sub-task list
      folded. Sub-task rows keep their own dots. It applies wherever the dot does (a project's
      focus view, the backlog, My board and the pinned dock); the tooltip and screen-reader label
      stay "Unread comments". Archived sub-tasks don't count
- [x] One timeline in the parent's sheet: the parent's **Comments** section lists its own
      comments and those of all its sub-tasks (archived sub-tasks excluded) in one oldest-first
      list, paged together with **Show older**. A sub-task's comment carries a small chip with
      the sub-task's current title just after the author's name; clicking it opens that
      sub-task's sheet. The header count ("Comments · 6") counts the whole timeline. Edit and
      delete follow the same rules as on the sub-task. The composer always posts to the parent.
      A sub-task's own sheet still lists only its own comments, never its parent's or siblings'
- [x] Moving between parents: the timeline follows the current structure, so a sub-task nested
      under a task (including by dragging, Phase 6.14) brings its comments into that task's timeline, and a sub-task
      promoted to a task takes its comments with it
- [x] Marking read: opening a parent's sheet marks the parent's comments and all its sub-tasks'
      comments read for you, clearing the parent's dot and every sub-task row's dot on that card,
      and marks read the mention notifications for those comments. Opening a sub-task's sheet
      still marks only that sub-task's comments read
- [x] Mention notifications on sub-task comments still open the sub-task's own sheet scrolled to
      the comment, as in Phase 6.17
- [x] Task references: typing `!!` in the composer (at the start of the text or after white space
      or an opening bracket) opens a picker of the tasks and sub-tasks in the same project, not
      archived, excluding the task being commented on; the shared backlog counts as one project
      and a My board task offers only that board's tasks. It filters by title as you type, shows
      a sub-task's parent title beside it, and is chosen with the arrow keys and Enter or a
      click, like the mention picker. The composer shows "!!Title"; the stored text holds a
      `!![task:<id>]` token, so a later rename shows the new title. The server rejects a token
      for a task outside the commented task's project
- [x] Reference chips: a reference reads as a chip with the task's current title that opens its
      sheet. An archived task's chip shows its title struck through and still opens it; a
      deleted task, or one moved to a project the reader can't see, reads "Unavailable task" and
      isn't a link. A reference only links: it sends no notification and adds nothing to the
      referenced task's comments or activity. In mention emails and notification details a
      reference reads as "!!Title"
- [x] Endpoints: `GET /api/tasks/:id/comments` on a task with sub-tasks returns the merged
      timeline, each comment carrying its `taskId`, plus the titles of its sub-tasks and of the
      tasks referenced on the page; `POST /api/tasks/:id/comments/read` on a parent marks its
      sub-tasks read too. A task DTO's `hasUnreadComments` becomes "this task or any of its
      sub-tasks"; `commentCount` stays the task's own. A `GET /api/tasks/:id/reference-candidates`
      (or a field on the existing mention-candidates response) feeds the `!!` picker
- [x] MCP: `list_task_comments` on a parent returns the merged timeline with each comment's
      `taskId`; `add_task_comment` accepts `!![task:<id>]` tokens in the body, limited to tasks in
      the same project
- [x] Tests: a sub-task's unread comment lights the parent's dot in every card view, including
      with the sub-task list folded, and an archived sub-task's doesn't; the parent's timeline
      merges and orders its own and its sub-tasks' comments, pages them together, chips the
      sub-task ones and opens the sub-task from the chip; a sub-task's sheet shows only its own;
      nesting and promoting move comments between timelines; opening the parent clears its and
      its sub-tasks' unread state and their mention notifications, while opening a sub-task
      clears only its own; the `!!` picker offers exactly the project's non-archived tasks (one
      backlog, one My board) without the current task; references store as tokens, render live
      titles, strike through archived tasks and show "Unavailable task" for deleted or hidden
      ones; references outside the project are rejected; references notify nobody; the MCP
      tools return `taskId` and accept reference tokens

**Decisions (2026-11-13).** Asked for by the user: a sub-task's unread comments put a dot on its
parent; the parent's sheet shows its sub-tasks' comments in one interleaved timeline with a chip
naming the sub-task, and the composer still posts to the parent; opening the parent marks its
sub-tasks' comments read too; `!!` references any task or sub-task in the same project and is
only a link, with no notification and no copy on the referenced task. Assumed on the user's
behalf, to correct if wrong: archived sub-tasks are left out of the parent's dot and timeline;
the sub-task's own sheet doesn't show its parent's comments; the header count covers the whole
timeline while the DTO's `commentCount` stays per task; mention notifications on sub-task
comments still open the sub-task; the `!!` picker leaves out archived tasks and the current task;
references to deleted or no-longer-visible tasks read "Unavailable task". This plan has no §14
Decisions section, so the entry is recorded here.

**Implementation notes (2026-11-13).** Built by two parallel agents on a contract landed first in
`packages/shared/src/comments.ts`: references store as `!![task:<id>]` tokens (`referenceToken`,
`REFERENCE_TOKEN_PATTERN`, `parseReferenceIds`), `commentSegments` gained a `reference` segment and
`commentLength` counts a reference as one character, `commentPlainText(body, nameOf, titleOf?)`
renders "!!Title" / "!!Unavailable task" for emails, notification excerpts and MCP, and the DTOs
carry `references`, `threadTasks`, `threadCommentCount` and read `summaries`.
- *Server* (`commentService.ts`, `commentSummary.ts`): a "thread" is the task plus its non-archived
  sub-tasks (read from the live structure, so nesting and promoting move comments between timelines
  with no data change); pages, counts and read markers run over it, and a sub-task's own page stays
  its own. `loadCommentSummaries` rolls a non-archived child's unread into its parent (one query,
  `parent_id = ANY(ids)` as well as `task_id = ANY(ids)`, so the Pinned list — which never asks for
  children — still dots). A write refuses `!!` tokens outside the commented task's project (archived
  targets and self-references pass; only the picker leaves them out), and reads resolve each token
  per reader through `projectRoleFor`, once per project. `referenceCandidates` is one same-project
  rule: the backlog and each personal board are single projects, so their scopes follow for free.
  Sub-tasks have no API to archive, so the dot/timeline tests archive one by `UPDATE`.
- *Client*: the dot work needed no card changes — the parent's dot reads the server's rolled-up
  `hasUnreadComments`. `lib/references.ts` mirrors `lib/mentions.ts`; the picker fires on `!!` at
  the start or after white space or an opening bracket (never on one `!`), a `!` inside the query
  ends it, and picking inserts "!!Title " with `toStoredRefs` swapping titles for tokens
  longest-first by literal scan. Editing an unavailable reference keeps its raw token through the
  round-trip (its title can't be re-chosen). Writes land in the *sheet's* page cache (`pageTaskId`)
  with `threadCommentCount`, so edits of a rolled-up comment from the parent's page update the right
  pages; the read `summaries` patch every card dot to the server's recomputed value. Chips:
  source chips `data-comment-source`, reference chips `data-reference`, sky tint, struck when
  archived, and plain "!!Unavailable task" when not available; when a chip's task is not in the
  loaded lists it renders as plain text (a title the app doesn't have would be stale).
- *Tests*: shared 129 (`comments.test.ts`), backend 492 (`comments.test.ts` now 32 tests, the two
  6.17 assertions 6.18 replaces flipped), frontend 421 (`references.test.ts` new, seven cases added
  to `TaskComments.test.tsx`). No browser check was done; the `!!` picker and chips in a real
  browser join Phase 7's E2E suite.

**Deliverable**: A parent task's card and sheet surface the whole conversation on it and its
sub-tasks, so a sub-task comment is never missed behind a folded list, and comments can link to
other tasks in the project with `!!` the way they mention people with `@`.

---

### Phase 6.19: Working weekends (short, between Phases 6.18 and 7)

Events such as a party fall on a Saturday, but the calendar treated weekends as days off: a phase
on a Saturday after a Friday phase counted as breaking their link, and moves skipped weekends. A
workspace setting now decides whether weekends are working days. With it on, nothing about
scheduling skips weekends; with it off, phases and projects keep to weekdays.

- [x] Setting: Settings > **General** has a **Working weekends** switch for the whole workspace,
      off by default. Everyone sees it; only system admins change it (`GET`/`PATCH
      /api/workspace/settings`, one `workspace_settings` row)
- [x] On: every day is a working day (`workspaceCalendar(true)`): durations, phase and project
      moves, auto-shift, the Schedule dialog's Compact and Expand, reminders carried along and
      default phase dates count every day, and any day can be a start or an end
- [x] Off: Monday to Friday, as before. A phase or project can't start or end on a weekend: the
      Schedule calendar greys weekend days out and can't pin them (arrow keys step over them),
      dragging a project on the roadmap snaps it to weekdays in the direction of the drag
      keeping its length in working days, a new project's default dates are on weekdays, and the
      API refuses a new or changed weekend start or end ("can't start or end on a weekend").
      Dates already on a weekend stay until they are changed
- [x] Finish → start links are met by any start after the predecessor's last day, weekends
      included (§2.3), so linking phases that are already in order never moves them
- [x] Tests: the calendar helpers (`toWorkingRange`, `moveRange`, reminders), the setting's
      access and default, weekend dates refused without it and allowed with it, and shifts that
      count every day with it (`workspaceSettings.test.ts`)

**Deliverable**: A workspace can schedule weekend work and events, or keep every phase and
project on weekdays, with one switch.

---

### Phase 6.20: Live updates for every viewer (short, between Phases 6.19 and 7)

A change visible to several people — in the app, or made through MCP by a personal API key — only
reached other viewers on refresh or window focus. Views now update themselves: every committed
change announces *what kind* of data it touched on a Postgres channel, the SSE stream carries
that to every open connection, and each viewer refetches just the queries that kind can move.
The announcement never carries data, and the actor's own connections are skipped: their tab has
already refetched what it wrote (other tabs of the same account share that skip; the next focus
or reconnect catches them up).

- [x] Announce: `announceChange(db, kind, actorUserId)` (`services/changeStream.ts`) notifies on a
       second channel (`powerscape_changes`, payload `[kind, actor]`) from inside the writing
       transaction, so Postgres delivers it only if that transaction commits — a rollback or a
       schedule dry-run announces nothing
- [x] Coverage: `writeAudit` announces every audited change, which is every REST and MCP entity
       write (tasks, phases, projects, dependencies, subscribers, members, task tags, attachments,
       undos and approved MCP writes alike); comments, tag CRUD, team changes (a user's role or
       status, invitations) and the workspace settings — un-audited paths — announce at their own
       service or route
- [x] Stream: the existing `/api/notifications/stream` connection now also carries `event: changed`
       with `{kinds: [...]}`; the hub merges announcements for 100ms, so one undo batch of dozens
       of audit rows is one event, and every replica listening to the channel serves the
       connections it holds (Phase 6.5's multi-instance rule unchanged)
- [x] Client: `applyChangeKinds` (`queries/useLiveSync.ts`) maps each kind to the query families
       the local mutations' `onSettled` handlers invalidate — boards, backlog, My board, Pinned,
       the roadmap, search and the team overview for any entity change, plus comments, tags,
       member/subscriber pickers, the user lists, and the activity feeds with every event. An
       unrecognised kind (a newer server) and a reconnect both refetch everything live (`catchUpLive`)
- [x] Long member names and emails no longer break Settings > People: each row's name and email
       truncate with a hover title and the action cluster stays on one line (invitations and the
       account card's email too)
- [x] Tests: hub delivery rules with fake connections (`notificationHub.test.ts`); a real-Postgres
       stream test that a committed change reaches every viewer but the actor
       (`notifications.test.ts`); the kind → queries mapping, merging and fallback (`useLiveSync.test.ts`)

**Deliverable**: Two people (or an MCP client and a person) working in the same workspace see each
other's changes without refreshing, on one stream that costs nothing when nothing changed.

---

### Phase 6.21: The newest comment on the expanded card (short, between Phases 6.20 and 7)

A thread of comments lived only in the task sheet, so a conversation could be running behind a
card nobody had opened. On an expanded card in the phase view — in every card view, since they
share the card — the newest active comment now shows directly under the markdown preview, and
clicking it jumps to that very comment in the task's sheet.

- [x] Data: each task DTO carries `latestComment` — the newest non-deleted comment of the task's
       thread (its own plus, for a parent, its non-archived sub-tasks', matching the sheet's merged
       thread and the unread dot) — as `{id, authorName, text, createdAt}`, where `text` is the
       excerpt `commentExcerpt` cuts (its first few non-blank lines, mentions read `@Name` and
       references `!!Title`). Null when the thread has no active comment; a deleted or archived
       newest comment falls back to the one before
- [x] Loading: `loadCommentSummaries` fetches it with the counts it already computes — one newest-
       comment query per task list plus two small lookups only when the shown lines hold mentions
       or references — so no per-card comment request is ever made. The sheet's page cache stays
       the source of the full thread
- [x] Card: a line directly under the description block when the card is expanded (the board-wide
       *Expand tasks*, the card's own chevron, or the description's click) — same inset as the
       description's own box and even breathing on every side, so it reads as part of the card: a
       small bubble icon, the author, the text on up to three clamped lines (hover for the excerpt
       whole) and the time. Clicking opens the task's sheet *at that comment* through the existing
       `?comment=` deep link (`openTask` takes the comment id), which loads older pages until the
       comment is in, scrolls to it and highlights it. On the card itself the highlight is a hover
       state only — the sheet's amber ring and wash appear while the pointer is over the row, and
       no standing selection marks it. Sub-task rows keep their one line as they are
- [x] Freshness: comment posts, edits and deletes from this tab refetch the card lists (the sheet's
       own pages stay patched in place), and the Phase 6.20 `comment` announcement does the same
       for every other viewer, so the line keeps up with the conversation live
- [x] Tests: the DTO line — newest of the merged thread, sub-task roll-up, fallback after delete
       or archive, mentions and references read, landing on the canvas's task rows
       (`comments.test.ts`); the card itself in all three views — hidden while collapsed, opens the
       sheet, nothing without an active comment, not on sub-task rows (`TaskCardComment.test.tsx`)

**Deliverable**: Expanding a card shows what the conversation about it last said, and one click
goes straight to that comment in the sheet.

---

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

*Last updated: 2026-11-13*
