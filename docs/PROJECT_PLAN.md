# Powerscape — Project Management Roadmap App

> A modern, animated, React-based project management tool with SQLite backend,
> dependency-aware timeline scheduling, and Eisenhower-matrix task management.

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
| **Eisenhower integration** | Every task is classified by urgency × importance, and each quadrant carries an SLA. |
| **Fluid & delightful** | Animations, micro-interactions, and sound-free joy. |
| **Local-first data** | SQLite on disk; sync-ready architecture. |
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
- **Drag-to-move**: grab a project bar and slide it — dependent projects follow.
- **Pinned projects**: a project can be pinned (`is_pinned`) so auto-shift never moves it; a shift that would violate a pinned project's constraints is reported as a conflict instead.
- **Zoom levels**: quarter, month, week.
- **Dates**: all dates are calendar dates (no time component) stored as ISO `YYYY-MM-DD`; durations derived from hours use a working calendar (Mon–Fri, 8h/day by default, configurable per workspace).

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
3. For each, compute the earliest dates that satisfy *every* incoming constraint (FS/SS constrain the start, FF constrains the end). A project is pushed **later only when a constraint is violated** — moving a project earlier never pulls its dependents back.
4. Report conflicts (a pinned project that would need to move) instead of moving it.
5. Before committing, show "this will move N projects" for confirmation; then animate the transition (smooth slide, not jump).

The engine is a pure function in `packages/shared`, used by the frontend for live drag previews and by the backend as the source of truth.

### 2.4 Tasks

Each project contains tasks:

- Task fields: title, description, **singular owner**, status, **Eisenhower quadrant** (this replaces a separate priority field — see §2.6), start date, due date, estimated hours, **predicted end date**.
- Each task has a **checklist** of simple to-do items (title, done, order). Checklist items are not prioritised individually; the task's quadrant covers them.
- Tasks appear as sub-items when a project is expanded.
- Owners are users (local or Entra-identity-linked).
- **Predicted end date** is computed from start date + estimated hours using the working calendar; if no estimate is set, it is entered manually. Displayed on the timeline.
- **Stakeholders** assigned to the parent project are also assignable to each task (e.g. "review", "notify", "approve" roles).

### 2.5 Stakeholders

Every project has **stakeholders** — users who are accountable or need visibility, but are not the project owner.

- Stakeholders are assigned to the project level.
- Each stakeholder gets a **stakeholder role**: `reviewer`, `approver`, `notify`, `cc`.
- Stakeholders can be assigned to individual tasks within the project:
  - Task-level stakeholder assignment **inherits** from the project by default.
  - Task-level overrides are allowed: add a stakeholder (or change their role) for one task, or exclude an inherited project stakeholder from one task.
- A user has one stakeholder role per project (and per task override).
- Stakeholder badges appear on the timeline and in project detail views.
- **Notifications** go to stakeholders at milestone events (project started, completed, delayed by auto-shift). MVP delivery is in-app (a `notifications` table + bell icon in the header); email is a post-MVP extension.

### 2.6 Eisenhower Matrix + SLAs

Every task is classified on the **Eisenhower Matrix** (Urgent × Important). The quadrant
is the task's only priority: there is no separate low/medium/high/critical field.

```
                       Urgent          Not urgent
                  ┌───────────────┬───────────────┐
    Important     │   Do First    │   Schedule    │
                  ├───────────────┼───────────────┤
    Not important │   Delegate    │   Eliminate   │
                  └───────────────┴───────────────┘
```

- Each task gets a quadrant label: **Do**, **Schedule**, **Delegate**, **Eliminate**. New tasks default to **Schedule**.
- Visual quadrant badges with color coding:
  - 🔴 Do First (urgent + important)
  - 🟡 Schedule (not urgent + important)
  - 🔵 Delegate (urgent + not important)
  - ⚪ Eliminate (neither)
- Users can drag tasks between quadrants to reclassify. Moving a task into **Delegate** prompts (optionally) to reassign its owner.

#### SLA presets

Each quadrant has an SLA: a target number of **working days** (per the working calendar)
from the moment a task enters the quadrant until it is done.

| Quadrant | Preset SLA | Target |
|----------|-----------|--------|
| **Do** | 1 working day | Done |
| **Delegate** | 3 working days | Done (by whoever it was handed to) |
| **Schedule** | 10 working days | Done |
| **Eliminate** | 20 working days | Done, deleted, or reclassified — a review deadline so these don't linger |

- The presets ship as defaults. System admins can change them in Settings; a change applies to tasks classified afterwards (existing SLA due dates are kept).
- **SLA clock**: starts when the task is created or moved into a quadrant. Reclassifying restarts it with the new quadrant's SLA, so promoting Schedule → Do gives 1 working day from that moment.
- **SLA due date** = `addWorkingDays(quadrant_set_at, sla_days)`. A task can still have its own `due_date`; the UI shows whichever is earlier as the effective deadline.
- **SLA status** (shown on task cards, the matrix and the board):
  - *On track* — more than 25% of the SLA left.
  - *At risk* — on the SLA due date itself, or once 25% or less of the SLA's working days remain (whichever comes first).
  - *Breached* — past the SLA due date and not done.
  - *Met* / *Missed* — recorded when the task is marked done.
- **Notifications**: the task owner is notified when a task becomes at risk; the owner and the project owner are notified when it breaches. A background job checks SLAs every 15 minutes.
- Completed tasks keep their met/missed result for reporting (Team Overview shows SLA compliance per person).
- Tasks in a **paused project** have their SLA clocks paused too (§2.7).

### 2.7 Pausing Projects

A project can be **paused** when work stops for a while (blocked, deprioritised, waiting on
someone). A paused project doesn't freeze on the timeline; it **slips one working day for
every working day it stays paused**, so the roadmap always shows when it can realistically
finish, and its dependents slip with it.

- **Pause = the "On hold" status.** Pausing sets the status to `on_hold` and remembers the
  previous status; resuming restores it. Choosing "On hold" in the status menu runs the same
  pause flow, so there is one concept, not two. Editors can pause and resume; completed and
  archived projects can't be paused.
- **Daily slip.** At the start of each working day (workspace timezone, `WORKSPACE_TIMEZONE`,
  default UTC) a background job pushes every paused project back by one working day:
  - *Not started yet* (today is before its start date): start and end both move one working day later.
  - *In progress*: the start stays (work already happened) and the end moves one working day
    later, so the remaining work keeps its length.
  - Dependents are then shifted with the normal auto-shift engine (§2.3), so FS/SS/FF links
    and lags are respected exactly as for a manual move.
  - The job records how far it has shifted each project (`pause_shifted_through`), so if the
    server was down it catches up by the number of working days missed, and running it twice
    on the same day does nothing.
- **Pinned and completed projects never move.** A manual move that would push them is
  refused, but a pause can't be refused by the passage of time. Instead the paused project and
  any other movable dependents keep slipping, the pinned project stays put, and the violated
  link is flagged as a **schedule conflict**: the arrow turns red on the timeline, both
  projects show a conflict badge, and both owners are notified. Conflicts aren't stored: any
  link whose constraint isn't met by the current dates is a conflict, so it clears as soon as
  it's resolved (dates moved, link removed, or the project unpinned).
- **Pause preview.** Before pausing, the dialog shows what will slip each day (this project
  plus N dependents) and the **slack**: how many working days of pause are left before it
  reaches a pinned or completed project ("Launch event is reached after 5 working days").
- **Resuming** stops the slip. It does **not** pull anything back: the time really passed.
  The project keeps its slipped dates; users can then drag it earlier if they catch up.
- **While paused**, the project can still be edited and dragged manually; the daily slip
  continues from wherever it is.
- **Tasks**: SLA clocks of the project's open tasks pause too. Each slipped working day
  also extends their `sla_due_date` by one working day, and no at-risk or breach
  notifications are sent for them until the project resumes.
- **Notifications**: members and stakeholders are told when a project is paused and resumed
  (with the total slip). Owners of dependent projects are told once, when the pause starts,
  that their project will now slip a day per day, rather than every day.
- **Timeline**: paused bars are drawn hatched with a pause icon, and the slipped portion
  since pausing is shaded so the accumulated delay is visible. A "Paused N days" badge
  shows in the label column.
- **History**: pausing, resuming and each daily slip are written to the audit log
  (`project_paused`, `project_resumed`, `project_pause_slipped`). Pause and resume can be
  undone like other actions; the daily slips can't, because they reflect elapsed time.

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
│  SQLite (WAL mode) via better-sqlite3               │
│  Auth: local (bcrypt) + Microsoft Entra (OIDC)      │
│  Server-side sessions stored in SQLite              │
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
| Database | **SQLite** via **better-sqlite3** | Zero-config, file-based, synchronous API, built-in online backup |
| Sessions | **Server-side sessions** in SQLite, opaque ID in an HTTP-only cookie | Revocable on logout; permissions always read fresh; no Redis needed |
| Auth (local) | **bcrypt** (cost 12) + rate-limited login | Standard, secure |
| Auth (SSO) | **Microsoft Entra ID** via OpenID Connect | Enterprise SSO |
| Shared code | **`packages/shared`** workspace | Types, validation schemas and the auto-shift engine used by both sides |

### 3.3 Docker Container Deployment

The entire application ships as a **single Docker image**: Fastify serves both the
REST API and the built frontend from the same origin. This avoids CORS, cross-origin
cookie issues, and build-time API URL configuration. Deployable on any container
runtime (Docker Engine, Kubernetes, Nomad, etc.) as a single replica.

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
# better-sqlite3 ships prebuilt linuxmusl binaries, so install scripts are skipped
# and no compiler toolchain is needed.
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

# SQLite data directory
RUN mkdir -p /data && chown appuser:appgroup /data
VOLUME ["/data"]

USER appuser
ENV DATABASE_PATH=/data/powerscape.db STATIC_DIR=/app/public PORT=8080
EXPOSE 8080
CMD ["node", "backend/dist/server.js"]
```

In local development the image is not used: `npm run dev` runs the Vite dev server
with a proxy from `/api` to the Fastify process, keeping everything same-origin.

#### Deployment Considerations

| Concern | Approach |
|---------|----------|
| **State persistence** | SQLite file on a named Docker volume (`sqlite-data`). The volume must be **local block storage**: WAL mode does not work on network filesystems (NFS, SMB, most RWX volumes). |
| **Secrets** | Injected via environment variables at runtime (SESSION_SECRET, Entra credentials) |
| **Health checks** | `/api/health` endpoint returning `{ status: "ok" }` after a trivial DB query |
| **Scaling** | **Exactly one replica.** SQLite allows one writer process; scaling out requires moving to libsql/Turso or Postgres (post-MVP). |
| **Updates** | **Stop-then-start** (Kubernetes `strategy: Recreate`), never rolling updates — two containers must never open the same database file. Expect a few seconds of downtime. |
| **Migrations** | Run automatically at startup inside a transaction, before the server starts listening |
| **Backups** | better-sqlite3's online `db.backup()` API, run on a schedule inside the app (e.g. nightly to `/data/backups`, keeping N copies). No `sqlite3` CLI is needed in the image. |
| **Resource limits** | 512 MB RAM + 1 CPU core (sensible default) |

#### docker-compose.yml

```yaml
services:
  app:
    build: .
    ports:
      - "8080:8080"
    environment:
      - SESSION_SECRET=${SESSION_SECRET}
      - PUBLIC_URL=${PUBLIC_URL:-http://localhost:8080}
      - ENTRA_TENANT_ID=${ENTRA_TENANT_ID}
      - ENTRA_CLIENT_ID=${ENTRA_CLIENT_ID}
      - ENTRA_CLIENT_SECRET=${ENTRA_CLIENT_SECRET}
    volumes:
      - sqlite-data:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "wget", "--spider", "-q", "http://localhost:8080/api/health"]
      interval: 15s
      timeout: 3s
      retries: 3
      start_period: 10s

volumes:
  sqlite-data:
```

`docker-compose.prod.yml` adds resource limits and log rotation on top of this file.

---

## 4. Data Model

### 4.1 Entity-Relationship

All dates are ISO `YYYY-MM-DD` text; timestamps are ISO-8601 UTC text. Foreign keys
are enforced (`PRAGMA foreign_keys = ON`). Users are **deactivated, never deleted**,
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
├── status (enum: planning, active, on_hold, completed, archived) — on_hold = paused (§2.7)
├── start_date (date, NOT NULL)
├── predicted_end_date (date, NOT NULL) — CHECK(predicted_end_date >= start_date)
├── actual_end_date (date, nullable) — set when status = completed
├── is_pinned (boolean, default false) — auto-shift never moves pinned projects
├── paused_at (timestamp, nullable)    — set while paused (status = on_hold); §2.7
├── paused_by (FK → users, nullable)
├── status_before_pause (enum, nullable) — restored on resume
├── pause_shifted_through (date, nullable) — last working day the daily slip was applied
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
├── owner_id (FK → users, ON DELETE RESTRICT) — **singular owner, NOT NULL**
├── title
├── description (TEXT)
├── status (enum: todo, in_progress, review, done)
├── eisenhower_quadrant (enum: do, schedule, delegate, eliminate; default schedule)
├── quadrant_set_at (timestamp, NOT NULL) — SLA clock start; reset on reclassification
├── sla_due_date (date, NOT NULL)        — quadrant_set_at + that quadrant's SLA (working days)
├── sla_breached_at (timestamp, nullable) — set by the SLA job; drives breach notifications
├── sla_met (boolean, nullable)          — set when status becomes done
├── start_date (date, NOT NULL)
├── due_date (date, nullable)
├── estimated_hours (decimal, nullable)
├── predicted_end_date (date, NOT NULL) — computed from start_date + estimated_hours
│                                         (working calendar) when an estimate exists,
│                                         otherwise entered manually
├── actual_end_date (date, nullable)
├── created_at
└── updated_at

checklist_items
├── id (PK)
├── task_id (FK → tasks, ON DELETE CASCADE)
├── title
├── completed (boolean)
├── order_index (integer)
└── created_at

quadrant_slas (SLA presets; one row per quadrant, editable by system admins)
├── quadrant (PK, enum: do, schedule, delegate, eliminate)
├── target_working_days (integer, > 0) — presets: do 1, delegate 3, schedule 10, eliminate 20
├── updated_by (FK → users, nullable)
└── updated_at

project_members (join table — access control)
├── project_id (FK → projects, ON DELETE CASCADE)
├── user_id (FK → users)
├── role (enum: viewer, editor, admin)
└── PRIMARY KEY(project_id, user_id)

stakeholders (join table — accountability/visibility, not access)
├── id (PK)
├── project_id (FK → projects, ON DELETE CASCADE)
├── user_id (FK → users)
├── stakeholder_role (enum: reviewer, approver, notify, cc)
└── UNIQUE(project_id, user_id)

task_stakeholders (per-task overrides of project stakeholders)
├── id (PK)
├── task_id (FK → tasks, ON DELETE CASCADE)
├── user_id (FK → users)
├── stakeholder_role (enum, nullable) — NULL when is_excluded
├── is_excluded (boolean, default false) — true removes an inherited stakeholder
└── UNIQUE(task_id, user_id)

notifications
├── id (PK)
├── user_id (FK → users, ON DELETE CASCADE)  — recipient
├── type (enum: project_started, project_completed, project_delayed, project_paused, project_resumed, project_schedule_conflict, task_sla_at_risk, task_sla_breached, ...)
├── entity_type
├── entity_id
├── payload (JSON)
├── read_at (nullable)
└── created_at

audit_log (also backs undo)
├── id (PK)
├── user_id (FK → users)
├── batch_id                       — groups the rows written by one action
│                                    (e.g. a move plus all its auto-shifts) for undo
├── action (enum: project_moved, dependency_added, task_created, ...)
├── entity_type
├── entity_id
├── old_values (JSON)
├── new_values (JSON)
└── created_at
```

#### Access rules

- **System admins** can see and manage everything, including the SLA presets.
- A project's **owner** is always treated as a project `admin` (stored as a `project_members` row, kept in sync on ownership change).
- **Project members** get access by role: `viewer` reads, `editor` edits projects/tasks/checklists, `admin` also manages members, stakeholders and dependencies.
- **Stakeholders** get read access to the project and receive notifications, but no edit rights unless they are also members.
- Dependencies between two projects require `editor` on both.

#### Stakeholder resolution (per task)

Effective stakeholders = project stakeholders − task rows with `is_excluded = true`
\+ task rows with `is_excluded = false` (a task row's role overrides the project role).

### 4.2 SQLite Schema (DDL)

> **Schema change for Phase 3.** Migration `001` was written before this decision and still has
> `tasks.priority` and `checklist_items.eisenhower_quadrant`. Phase 3 adds a migration that
> drops both, adds the task quadrant/SLA columns above (with an index on `sla_due_date` for the
> SLA job), and creates and seeds `quadrant_slas`. No tasks exist yet, so nothing needs converting.

The full DDL, with indexes on every foreign key, is the first migration:
`backend/src/db/migrations/001_init.sql`. Later schema changes are new numbered
migrations in the same folder, applied automatically at startup.

---

## 5. UI/UX Design

### 5.1 Views

| View | Description |
|------|-------------|
| **Roadmap (Timeline)** | Primary view — horizontal scrollable Gantt chart with project bars, dependency arrows, and drag handles. |
| **Project Detail** | Expanded project showing tasks (with quadrant badges, SLA status and checklists), the project's Eisenhower grid, members, **stakeholders (project + task level)**, dependency graph, **predicted end dates**. |
| **Task Board** | Kanban-style board filtered by project or across all projects. |
| **Eisenhower Matrix** | Dedicated quadrant view of all your tasks (filterable by project/owner), sorted within each quadrant by SLA due date, with at-risk and breached tasks highlighted. |
| **Team Overview** | Per-user workload view (tasks assigned, hours estimated, tasks per quadrant, SLA compliance). |
| **Settings** | Account, appearance, SSO configuration, team management, SLA presets (admins). |

### 5.2 Interaction Design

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

#### Pausing a Project

```
User clicks Pause (project page or the bar's menu), or sets status to On hold
  ↓
Pause dialog: "Each working day paused pushes this project and N dependents back
one day. Launch event (pinned) is reached after 5 working days."
  ↓
On confirm, the bar turns hatched with a pause icon
  ↓
Each working day, the bar (and dependents) slide one day later; the slipped
portion is shaded and the label shows "Paused N days"
  ↓
Resume: hatching clears, dates stay where they slipped to; toast summarises
the total slip with Undo (reverts the resume, not the slip)
```

#### Eisenhower Quadrant Drag

```
User drags a task card between quadrants
  ↓
Spring animation follows the cursor
  ↓
On drop, reclassify, restart the SLA clock, and re-sort by SLA due date
  ↓
Dropping into Delegate offers to reassign the owner
  ↓
Subtle haptic-style visual feedback (color pulse)
```

### 5.3 Visual Style

- **Color palette**: Dark mode primary, with vibrant project color tags.
- **Typography**: Inter or Geist Sans (modern, clean).
- **Animation philosophy**:
  - Spring-based motion (natural, not linear).
  - Layout animations for project repositioning (`layoutId` in Motion.dev).
  - Staggered animations for dependent project shifts.
  - Micro-interactions on hover, click, and completion.
- **Iconography**: Lucide React (clean, consistent).

### 5.4 Component Hierarchy (Frontend)

```
App
├── AppShell (sidebar + main content)
│   ├── Sidebar (nav, projects list)
│   ├── Header (search, user menu, notifications)
│   └── MainContent
│       ├── TimelineView
│       │   ├── TimelineCanvas (SVG)
│       │   │   ├── ProjectBar (draggable)
│       │   │   ├── DependencyArrow
│       │   │   └── TimelineGrid (months, quarters)
│       │   └── TimelineControls (zoom, today button)
│       ├── ProjectDetail
│       │   ├── ProjectHeader
│       │   ├── TaskList
│       │   │   └── TaskCard (expandable; QuadrantBadge, SlaStatus)
│       │   │       └── ChecklistPanel (plain to-dos)
│       │   ├── EisenhowerMatrix (this project's tasks)
│       │   │   ├── DoQuadrant
│       │   │   ├── ScheduleQuadrant
│       │   │   ├── DelegateQuadrant
│       │   │   └── EliminateQuadrant
│       │   └── MembersPanel
│       │   └── StakeholdersPanel
│       │       ├── ProjectStakeholders (inherited from project)
│       │       ├── TaskStakeholders (inherited + per-task overrides)
│       │       └── StakeholderBadge (with role indicator)
│       ├── TaskBoard (Kanban)
│       ├── EisenhowerOverview (all tasks, reuses EisenhowerMatrix)
│       └── Settings
│           └── SlaPresetsPanel (admins)
└── Modals (Add Project, Add Task, Confirm Shift, Pause Project, Assign Stakeholder, etc.)
```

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
  GET    /api/auth/me                  → current user info

INVITATIONS (system admin)
  GET    /api/invitations
  POST   /api/invitations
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
  POST   /api/projects/:id/pause/preview  → daily slip impact: dependents affected, slack before a
                                            pinned/completed project is reached
  POST   /api/projects/:id/pause          → editor; status → on_hold, starts the daily slip
  POST   /api/projects/:id/resume         → editor; restores previous status, stops the slip

DEPENDENCIES
  POST   /api/projects/:id/dependencies   → add
  DELETE /api/projects/:id/dependencies/:depId

TASKS
  GET    /api/projects/:projectId/tasks
  POST   /api/projects/:projectId/tasks       → quadrant optional (default schedule); SLA computed
  PATCH  /api/tasks/:id                       → changing quadrant restarts the SLA clock
  DELETE /api/tasks/:id
  GET    /api/tasks?quadrant=&projectId=&ownerId=&sla=at_risk|breached
                                              → cross-project list for the Eisenhower overview

SLA PRESETS
  GET    /api/sla-presets                     → current target per quadrant
  PUT    /api/sla-presets                     → system admin; applies to future classifications

CHECKLIST
  GET    /api/tasks/:taskId/checklist
  POST   /api/tasks/:taskId/checklist
  PATCH  /api/checklist/:id
  DELETE /api/checklist/:id

TEAM
  GET    /api/users
  POST   /api/users
  GET    /api/projects/:id/members
  POST   /api/projects/:id/members
  DELETE /api/projects/:id/members/:userId

STAKEHOLDERS
  GET    /api/projects/:id/stakeholders          → list project stakeholders
  POST   /api/projects/:id/stakeholders          → add stakeholder (with role)
  DELETE /api/projects/:id/stakeholders/:userId  → remove stakeholder
  GET    /api/tasks/:taskId/stakeholders         → list task stakeholders (inherited + overrides)
  POST   /api/tasks/:taskId/stakeholders         → add task-level stakeholder override
  DELETE /api/tasks/:taskId/stakeholders/:userId → remove task-level stakeholder override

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
SQLite transaction and one `audit_log` batch, so a single undo reverts it. Required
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
│       │   ├── types/           # Project, Task, Stakeholder, API DTOs
│       │   ├── schemas/         # Zod request/response schemas
│       │   ├── scheduler.ts     # Auto-shift engine (pure, see §6.2)
│       │   ├── calendar.ts      # Working-day arithmetic
│       │   ├── stakeholders.ts  # Inheritance resolution (project → task)
│       │   └── eisenhower.ts    # Quadrants, SLA presets, SLA due date + status
│       └── package.json
│
├── frontend/                    # React + TypeScript app
│   ├── src/
│   │   ├── components/          # Reusable UI
│   │   │   ├── timeline/        # TimelineView, ProjectBar, DependencyArrow
│   │   │   ├── projects/        # ProjectDetail, ProjectHeader
│   │   │   ├── tasks/           # TaskCard, TaskList
│   │   │   ├── checklist/       # ChecklistPanel
│   │   │   ├── eisenhower/      # EisenhowerMatrix, QuadrantBadge, SlaStatus
│   │   │   ├── stakeholders/    # StakeholdersPanel, ProjectStakeholders,
│   │   │   │   │               #   TaskStakeholders, StakeholderBadge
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
│   │   │   ├── useStakeholders.ts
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
│   │   │   ├── pauseService.ts  # Pause/resume + daily slip job (catch-up aware, idempotent)
│   │   │   ├── authService.ts
│   │   │   ├── notificationService.ts
│   │   │   ├── slaService.ts    # Every 15 min: flag at-risk/breached tasks, notify
│   │   │   ├── backupService.ts # Scheduled db.backup()
│   │   │   └── projectService.ts
│   │   ├── db/                  # Database layer
│   │   │   ├── sqlite.ts        # Connection, pragmas (WAL, foreign_keys)
│   │   │   ├── migrations/      # Numbered SQL migrations
│   │   │   └── queries.ts       # SQL queries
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

The scope grew to include stakeholders, notifications, undo, all six views and project
pausing, so the timeline is **19 weeks** (up from 16).

### Phase 1: Foundation (Weeks 1–3)

- [x] Scaffold npm workspaces monorepo (`packages/shared`, `frontend`, `backend`), commit lockfile
- [ ] CI pipeline: typecheck, lint, test, Docker build *(workflow written without lint; not yet run on GitHub)*
- [ ] Single-image Dockerfile + docker-compose.yml; `docker compose up` works from day one *(written; image build not yet verified)*
- [x] SQLite connection, pragmas, migration runner, initial schema
- [x] Server-side sessions, auth middleware, rate-limited local login
- [x] Admin bootstrap + invitation flow
- [x] Basic project CRUD API with access rules
- [x] Scaffold React app with Tailwind + Radix UI; Vite dev proxy
- [x] Sidebar + navigation shell
- [x] Tests: auth, sessions, access rules, project CRUD

**Deliverable**: An admin can invite users; users can sign in and create/read/update/delete projects, running from the Docker image.

### Phase 2: Timeline & Dependencies (Weeks 4–7)

- [x] Working calendar (`packages/shared/calendar.ts`)
- [x] Auto-shift engine (topological, §6.2) with the full unit-test list
- [x] Custom SVG TimelineView with draggable project bars and live preview
- [x] Dependency links (add/edit/remove, lag/lead), visual arrows
- [x] Cycle and self-dependency detection
- [x] Pinned projects + conflict reporting; move preview/confirm dialog
- [x] Transactional move endpoint + audit batches + undo

**Deliverable**: Drag a project, see dependents shift (correctly for multi-predecessor graphs), confirm, and undo.

### Phase 3: Tasks, Checklists & Stakeholders (Weeks 8–11)

- [ ] Migration: drop `tasks.priority` and `checklist_items.eisenhower_quadrant`; add task quadrant/SLA columns; seed `quadrant_slas`
- [ ] Task CRUD within projects, owner selection, predicted end date
- [ ] Eisenhower quadrant per task with drag-to-reclassify (Delegate offers reassignment)
- [ ] SLA presets, SLA due date/status, background SLA job with at-risk and breach notifications
- [ ] Checklist items per task (plain to-dos)
- [ ] Project stakeholders + task-level overrides (add / exclude)
- [ ] In-app notifications for stakeholder milestone events
- [ ] Tests: SLA due dates across weekends, reclassification resets, at-risk/breach transitions, met/missed; stakeholder resolution; notifications; task/checklist APIs

**Deliverable**: Tasks prioritised on the Eisenhower matrix with SLAs and notifications, checklists, and stakeholders.

### Phase 4: Views & Pausing (Weeks 12–14)

- [ ] Task Board (Kanban) — per project and across projects
- [ ] Eisenhower Overview — all tasks by quadrant, sorted by SLA due date, at-risk/breached highlighted
- [ ] Team Overview — per-user workload (tasks, estimated hours, SLA compliance)
- [ ] SLA presets editor in Settings (admins)
- [x] Settings — account, team management, invitations
- [ ] Project pausing (§2.7): pause/resume API and dialog with slack preview, daily slip job with
      catch-up, schedule-conflict flagging, paused task SLA clocks, hatched timeline bars. The
      migration treats any project already "On hold" as paused from the day it runs.
- [ ] Tests: slip before vs after start, catch-up after downtime, idempotent reruns, pinned
      conflicts, SLA extension, resume doesn't pull back, undo of pause/resume

**Deliverable**: All six views from §5.1 are usable, and projects can be paused and resumed.

### Phase 5: Microsoft Entra SSO (Weeks 15–16)

- [ ] Register app in Entra (client ID, tenant ID, redirect URI)
- [ ] OIDC authorize + callback with PKCE, `state` and `nonce`
- [ ] Identity lookup by (`tid`, `oid`); invitation-gated first sign-in
- [ ] Explicit account linking from Settings
- [ ] SSO button on login page
- [ ] Tests: callback validation, rejected tenants, no email-based linking

**Deliverable**: Users can sign in via Microsoft Entra SSO.

### Phase 6: Polish & Animations (Weeks 17–18)

- [x] Motion.dev spring animations on timeline
- [x] Staggered dependent project shifts
- [ ] Micro-interactions (hover, click, completion)
- [x] Light, dark and device (follow OS) themes, saved per user
- [ ] Responsive layout: full editing on desktop and tablet; read-only timeline and task views on mobile
- [ ] Keyboard shortcuts

**Deliverable**: A polished, delightful user experience.

### Phase 7: Launch Prep (Week 19)

- [ ] E2E tests (Playwright) against the Docker image
- [ ] Performance audit (Lighthouse; auto-shift benchmark with 100+ projects)
- [ ] Accessibility audit (axe-core, keyboard nav)
- [ ] Backup/restore drill
- [x] docker-compose.prod.yml (resource limits, log rotation)
- [ ] Documentation (README, API docs, deployment guide, user guide)

**Deliverable**: Production-ready app with tests, docs, and a single `docker compose up` command that runs everything.

---

## 10. Risk Register

| Risk | Impact | Likelihood | Mitigation |
|------|--------|------------|------------|
| SQLite write concurrency | Medium | Low | WAL mode, short transactions, single replica. Comfortable for teams of dozens to low hundreds; migrate to libsql/Turso or Postgres if write contention shows up in monitoring |
| Database on a network filesystem / two replicas | High | Medium | Document local-volume requirement and `Recreate` strategy; refuse to start if the DB is locked by another process |
| Circular dependencies | High | Medium | Detect and block on creation; show clear error |
| Animation performance with many projects | Medium | Medium | Virtualize timeline; cap visible window; use `will-change` |
| Entra SSO configuration complexity | Medium | High | Provide clear setup wizard; fallback to local auth |
| Entra account takeover via email matching | High | Medium | Match identities on (`tid`, `oid`) only; explicit linking (§7.3) |
| Forgotten paused projects silently push the roadmap back | Medium | Medium | Pause preview shows slack; dependent owners are notified at pause; "Paused N days" badge; pinned projects are never moved and clashes are flagged as conflicts |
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

- [ ] **Email notifications** — deliver stakeholder notifications by email as well as in-app
- [ ] **Real-time collaboration** — WebSockets for live timeline editing
- [ ] **Cloud sync** — Optional hosted backend (libsql/Turso)
- [ ] **Reporting** — Burndown charts, velocity, resource allocation
- [ ] **Templates** — Pre-built project templates
- [ ] **Integrations** — GitHub, Jira, Slack webhooks
- [ ] **Mobile app** — React Native wrapper
- [ ] **Custom views** — User-defined dashboard widgets
- [ ] **File attachments** — Attach documents/images to tasks
- [ ] **Time tracking** — Log actual hours per task

---

## 13. Open Questions

- **Working calendar**: is a single workspace-wide calendar enough, or do holidays
  and per-user availability matter for predicted end dates?

## 14. Decisions

- **2026-10-26 — Eisenhower quadrants replace task priority.** Quadrants live on tasks
  (not checklist items), and the separate `priority` field is dropped, so there is one
  prioritisation system. Each quadrant has a preset SLA (§2.6): Do 1, Delegate 3,
  Schedule 10, Eliminate 20 working days, editable by admins.
- **2026-10-26 — Projects can be paused.** Pausing reuses the On hold status and slips the
  project one working day per working day paused (the start too if it hasn't started),
  shifting dependents through auto-shift. Resuming stops the slip without pulling dates
  back. Pinned projects are never moved; clashes become flagged schedule conflicts (§2.7).

---

*Last updated: 2026-10-26*
