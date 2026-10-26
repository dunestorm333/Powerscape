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
| **Eisenhower integration** | Every checklist item is classified by urgency × importance. |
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
- **Zoom levels**: quarter, month, week.

### 2.2 Dependencies

- Directed acyclic graph (DAG) of project-to-project links.
- Types: Finish-to-Start (default), Start-to-Start, Finish-to-Finish.
- Visual dependency arrows on the timeline.
- Circular-dependency detection on creation.

### 2.3 Auto-Shift Engine

When a project's dates change:

1. Traverse all downstream projects (BFS/DFS on the DAG).
2. Recalculate earliest start dates respecting dependency constraints.
3. Animate the transition (smooth slide, not jump).
4. Flag conflicts (overlapping constrained projects).

### 2.4 Tasks

Each project contains tasks:

- Task fields: title, description, **singular owner**, status, priority, due date, **predicted end date**.
- Tasks appear as sub-items when a project is expanded.
- Owners are users (local or Entra-identity-linked).
- **Predicted end date** is computed from task start + estimated hours; displayed on the timeline.
- **Stakeholders** assigned to the parent project are also assignable to each task (e.g. "review", "notify", "approve" roles).

### 2.6 Stakeholders

Every project has **stakeholders** — users who are accountable or need visibility, but are not the project owner.

- Stakeholders are assigned to the project level.
- Each stakeholder gets a **stakeholder role**: `reviewer`, `approver`, `notify`, `cc`.
- Stakeholders can be assigned to individual tasks within the project:
  - Task-level stakeholder assignment **inherits** from the project by default.
  - Task-level overrides are allowed (add/remove specific stakeholders on a per-task basis).
- Stakeholder badges appear on the timeline and in project detail views.
- Notifications can be sent to stakeholders at milestone events (project started, completed, delayed).

### 2.7 Checklist Items + Eisenhower Matrix

Every task has a checklist. Each checklist item is classified on the
**Eisenhower Matrix** (Urgent × Important):

```
                    Important
                  ┌───────────┼───────────┐
                  │  Do First  │  Schedule  │
                  │  (Urgent   │  (Not
                  │   + Imp.) │  Urgent +
                  │           │   Imp.)    │
    ──────────────┼───────────┼───────────┼─────────────
                  │  Delegate  │  Neither    │
                  │  (Urgent   │           │
                  │   + N.I.) │           │
                  └───────────┴───────────┘
               Not Urgent
```

- Each item gets a quadrant label: **Do**, **Schedule**, **Delegate**, **Eliminate**.
- Visual quadrant badges with color coding:
  - 🔴 Do First (urgent + important)
  - 🟡 Schedule (not urgent + important)
  - 🔵 Delegate (urgent + not important)
  - ⚪ Eliminate (neither)
- Users can drag items between quadrants to reclassify.

---

## 3. Architecture

### 3.1 High-Level Stack

```
┌─────────────────────────────────────────────────────┐
│                    Frontend                         │
│  React 19 + TypeScript + Vite                     │
│  Motion.dev (animations)                         │
│  TanStack Router (routing)                         │
│  TanStack Query (server state)                     │
│  Zustand (client state)                            │
│  React Flow / D3 (timeline rendering)              │
│  Radix UI (accessible primitives)                  │
└──────────────────────┬──────────────────────────────┘
                       │ REST / GraphQL
┌──────────────────────▼──────────────────────────────┐
│                    Backend                          │
│  Node.js + TypeScript (or Rust actix)              │
│  SQLite (SQLite WAL mode, possibly libsql/faster)  │
│  Auth: Local bcrypt + Microsoft Entra (OIDC)       │
│  Redis (optional caching / session store)          │
└─────────────────────────────────────────────────────┘
```

### 3.2 Technology Decisions

| Layer | Choice | Rationale |
|-------|--------|-----------|
| Frontend framework | **React 19** (Server Components optional) | Mature ecosystem, great animation library support |
| Language | **TypeScript** | Type safety across frontend + backend |
| Build tool | **Vite** | Fast HMR, great DX |
| Animations | **Motion.dev** | Declarative, spring physics, layout animations; the modern evolution of Framer Motion |
| State management | **Zustand** (client) + **TanStack Query** (server) | Minimal boilerplate, great devtools |
| Routing | **TanStack Router** | Type-safe routing, file-based codegen |
| UI primitives | **Radix UI** + **Tailwind CSS** | Accessible, composable, customizable |
| Timeline rendering | **React Flow** (nodes = projects) or custom SVG | Canvas-level control for dependency arrows |
| Backend | **Node.js + Fastify** or **Rust + Actix-web** | Node for speed of dev; Rust if performance is critical |
| Database | **SQLite** (with `libsql` or `better-sqlite3`) | Zero-config, file-based, easy backup, fast for local |
| Auth (local) | **bcrypt** hashed passwords + HTTP-only JWT cookies | Standard, secure |
| Auth (SSO) | **Microsoft Entra ID** via OpenID Connect | Enterprise SSO, SAML/OIDC support |
| File attachments | Local filesystem, stored in workspace dir | Simple, no external dependency |

### 3.3 Docker Container Deployment

The entire application ships as a single Docker image, deployable on any container
runtime (Docker Engine, Kubernetes, Nomad, etc.).

#### Multi-Stage Dockerfile (Frontend)

```dockerfile
# ---- Build stage ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- Production stage ----
FROM node:22-alpine AS production
WORKDIR /app
ENV NODE_ENV=production

# Non-root user for security
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json

USER appuser
EXPOSE 3000
CMD ["node", "dist/index.js"]
```

#### Multi-Stage Dockerfile (Backend)

```dockerfile
# ---- Build stage ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- Production stage ----
FROM node:22-alpine AS production
WORKDIR /app
ENV NODE_ENV=production

RUN addgroup -S appgroup && adduser -S appuser -G appgroup

COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json

# SQLite data directory
RUN mkdir -p /data && chown appuser:appgroup /data
VOLUME ["/data"]

USER appuser
EXPOSE 8080
CMD ["node", "dist/server.js"]
```

#### docker-compose.yml (Local Development)

```yaml
services:
  frontend:
    build:
      context: ./frontend
      dockerfile: Dockerfile
    ports:
      - "3000:3000"
    environment:
      - API_URL=http://backend:8080
    depends_on:
      - backend
    restart: unless-stopped

  backend:
    build:
      context: ./backend
      dockerfile: Dockerfile
    ports:
      - "8080:8080"
    environment:
      - DATABASE_PATH=/data/powerscape.db
      - JWT_SECRET=${JWT_SECRET}
      - ENTRA_TENANT_ID=${ENTRA_TENANT_ID}
      - ENTRA_CLIENT_ID=${ENTRA_CLIENT_ID}
      - ENTRA_CLIENT_SECRET=${ENTRA_CLIENT_SECRET}
    volumes:
      - sqlite-data:/data
    restart: unless-stopped

volumes:
  sqlite-data:
```

#### Deployment Considerations

| Concern | Approach |
|---------|----------|
| **State persistence** | SQLite file mounted as a named Docker volume (`sqlite-data`) |
| **Secrets** | Injected via environment variables at runtime (JWT_SECRET, Entra credentials) |
| **Health checks** | `/api/health` endpoint returning `{ status: "ok" }` |
| **Horizontal scaling** | Single-node by design (SQLite file lock); for multi-node, swap SQLite for libsql/Turso |
| **Rolling updates** | Standard Docker/Kubernetes rolling update; SQLite WAL mode handles concurrent reads fine |
| **Backups** | `sqlite3 powerscape.db ".backup '/backup/path'"` — scheduled via cron or sidecar |
| **Resource limits** | Frontend: 256 MB RAM; Backend: 512 MB RAM + 1 CPU core (sensible defaults) |

#### Docker Compose (Production) — with health checks

```yaml
services:
  frontend:
    build: ./frontend
    ports:
      - "3000:3000"
    environment:
      - API_URL=http://backend:8080
    depends_on:
      backend:
        condition: service_healthy
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "wget", "--spider", "http://localhost:3000"]
      interval: 30s
      timeout: 5s
      retries: 3

  backend:
    build: ./backend
    ports:
      - "8080:8080"
    environment:
      - DATABASE_PATH=/data/powerscape.db
      - JWT_SECRET=${JWT_SECRET}
      - ENTRA_TENANT_ID=${ENTRA_TENANT_ID}
      - ENTRA_CLIENT_ID=${ENTRA_CLIENT_ID}
      - ENTRA_CLIENT_SECRET=${ENTRA_CLIENT_SECRET}
    volumes:
      - sqlite-data:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "wget", "--spider", "http://localhost:8080/api/health"]
      interval: 15s
      timeout: 3s
      retries: 3
      start_period: 10s

volumes:
  sqlite-data:
```

---

## 4. Data Model

### 4.1 Entity-Relationship

```
users
├── id (PK)
├── email (unique)
├── display_name
├── password_hash (nullable — null for Entra-only)
├── is_entra_user (boolean)
├── entra_id (nullable)
├── avatar_url (nullable)
└── created_at

projects
├── id (PK)
├── owner_id (FK → users)          — **singular owner, NOT NULL**
├── name
├── description (TEXT)
├── color_tag (string)
├── status (enum: planning, active, on_hold, completed, archived)
├── start_date (date)
├── predicted_end_date (date)       — **NOT NULL**
├── actual_end_date (date, nullable) — set when status = completed
├── created_at
└── updated_at

dependencies
├── id (PK)
├── source_project_id (FK → projects)
├── target_project_id (FK → projects)
├── dependency_type (enum: FS, SS, FF)
└── UNIQUE(source_project_id, target_project_id)

tasks
├── id (PK)
├── project_id (FK → projects)
├── owner_id (FK → users)          — **singular owner, NOT NULL**
├── title
├── description (TEXT)
├── status (enum: todo, in_progress, review, done)
├── priority (enum: low, medium, high, critical)
├── due_date (date, nullable)
├── predicted_end_date (date)       — **NOT NULL, computed from start + estimated_hours**
├── actual_end_date (date, nullable)
├── estimated_hours (decimal, nullable)
├── created_at
└── updated_at

checklist_items
├── id (PK)
├── task_id (FK → tasks)
├── title
├── completed (boolean)
├── eisenhower_quadrant (enum: do, schedule, delegate, eliminate)
├── order_index (integer)
└── created_at

stakeholders (join table)
├── id (PK)
├── project_id (FK → projects)
├── user_id (FK → users)
├── stakeholder_role (enum: reviewer, approver, notify, cc)
└── UNIQUE(project_id, user_id)

task_stakeholders (join table)
├── id (PK)
├── task_id (FK → tasks)
├── user_id (FK → users)
├── stakeholder_role (enum: reviewer, approver, notify, cc)
└── UNIQUE(task_id, user_id)

project_members (join table)
├── project_id (FK → projects)
├── user_id (FK → users)
├── role (enum: viewer, editor, admin)
└── UNIQUE(project_id, user_id)

audit_log (optional, for undo)
├── id (PK)
├── user_id (FK → users)
├── action (enum: project_moved, dependency_added, task_created, ...)
├── entity_type
├── entity_id
├── old_values (JSON)
├── new_values (JSON)
└── created_at
```

### 4.2 SQLite Schema (DDL)

See `schema/powerscape.sql` for the full DDL.

---

## 5. UI/UX Design

### 5.1 Views

| View | Description |
|------|-------------|
| **Roadmap (Timeline)** | Primary view — horizontal scrollable Gantt chart with project bars, dependency arrows, and drag handles. |
| **Project Detail** | Expanded project showing tasks, checklist items (Eisenhower grid), members, **stakeholders (project + task level)**, dependency graph, **predicted end dates**. |
| **Task Board** | Kanban-style board filtered by project or across all projects. |
| **Eisenhower Matrix** | Dedicated quadrant view showing all checklist items sorted by urgency/importance. |
| **Team Overview** | Per-user workload view (tasks assigned, hours estimated). |
| **Settings** | Account, SSO configuration, team management. |

### 5.2 Interaction Design

#### Timeline Dragging

```
User grabs Project A's bar
  ↓
Motion.dev springs the bar to new position
  ↓
On release, auto-shift engine computes new dates
  ↓
Dependent projects (B, C) animate forward with staggered delays
  ↓
If a conflict exists (e.g., Project D is fixed), show a warning toast
```

#### Eisenhower Quadrant Drag

```
User drags a checklist item between quadrants
  ↓
Spring animation follows the cursor
  ↓
On drop, reclassify and re-sort within the quadrant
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
│       │   ├── TimelineCanvas (SVG/React Flow)
│       │   │   ├── ProjectBar (draggable)
│       │   │   ├── DependencyArrow
│       │   │   └── TimelineGrid (months, quarters)
│       │   └── TimelineControls (zoom, today button)
│       ├── ProjectDetail
│       │   ├── ProjectHeader
│       │   ├── TaskList
│       │   │   └── TaskCard (expandable)
│       │   │       └── ChecklistPanel
│       │   │           └── EisenhowerMatrix
│       │   │               ├── DoQuadrant
│       │   │               ├── ScheduleQuadrant
│       │   │               ├── DelegateQuadrant
│       │   │               └── EliminateQuadrant
│       │   └── MembersPanel
│       │   └── StakeholdersPanel
│       │       ├── ProjectStakeholders (inherited from project)
│       │       ├── TaskStakeholders (inherited + per-task overrides)
│       │       └── StakeholderBadge (with role indicator)
│       ├── TaskBoard (Kanban)
│       ├── EisenhowerOverview
│       └── Settings
└── Modals (Add Project, Add Task, Confirm Shift, Assign Stakeholder, etc.)
```

---

## 6. Backend API

### 6.1 REST Endpoints

```
AUTH
  POST   /api/auth/local/register
  POST   /api/auth/local/login
  POST   /api/auth/local/logout
  POST   /api/auth/entra/authorize     → redirects to Microsoft
  POST   /api/auth/entra/callback      ← Microsoft OIDC callback
  GET    /api/auth/me                  → current user info

PROJECTS
  GET    /api/projects                    → list (with query filters)
  GET    /api/projects/:id                → project detail (incl. tasks, deps)
  POST   /api/projects                    → create
  PATCH  /api/projects/:id                → update
  DELETE /api/projects/:id                → archive/delete
  POST   /api/projects/:id/move           → batch move (triggers auto-shift)

DEPENDENCIES
  POST   /api/projects/:id/dependencies   → add
  DELETE /api/projects/:id/dependencies/:depId

TASKS
  GET    /api/projects/:projectId/tasks
  POST   /api/projects/:projectId/tasks
  PATCH  /api/tasks/:id
  DELETE /api/tasks/:id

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

AUDIT
  GET    /api/audit?entityType=&entityId=
```

### 6.2 Auto-Shift Algorithm

```typescript
function autoShiftProjects(movedProject: Project, allProjects: Project[],
                           dependencies: Dependency[]): Map<ProjectId, DateChange> {
  const changes = new Map<ProjectId, DateChange>();

  // BFS from moved project through downstream dependencies
  const queue = [movedProject.id];
  const visited = new Set([movedProject.id]);

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const current = projects.get(currentId);

    // Find all projects that depend on current
    const downstream = dependencies.filter(d => d.sourceProjectId === currentId);

    for (const dep of downstream) {
      const target = projects.get(dep.targetProjectId);
      if (!target || visited.has(target.id)) continue;

      // Recalculate earliest start based on dependency type
      const newStart = calculateNewStart(current, target, dep);
      if (newStart !== target.startDate) {
        changes.set(target.id, {
          oldStart: target.startDate,
          oldEnd: target.endDate,
          newStart,
          newEnd: calculateNewEnd(newStart, target),
        });
        target.startDate = newStart;
        target.endDate = calculateNewEnd(newStart, target);
      }

      visited.add(target.id);
      queue.push(target.id);
    }
  }

  return changes;
}
```

---

## 7. Authentication

### 7.1 Local Accounts

- Registration with email + password (bcrypt hashed, salt rounds = 12).
- Login returns HTTP-only, Secure, SameSite=Strict JWT cookie.
- JWT payload: `{ userId, email, displayName, permissions }`.
- Token expiry: 24 hours (refresh token: 7 days).

### 7.2 Microsoft Entra SSO

- Register app as OAuth 2.0 / OpenID Connect provider in Entra.
- Flow:
  1. User clicks "Sign in with Microsoft" → redirect to `https://login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize`.
  2. Microsoft redirects back with `code` to `/api/auth/entra/callback`.
  3. Exchange code for ID token + access token.
  4. Extract `email`, `name`, and Entra `object_id`.
  5. If user exists locally (matched by email), link the Entra identity.
  6. If new, create a local user record linked to Entra.
  7. Issue session JWT.

### 7.3 Auth Middleware

```
Request → Check JWT cookie
         → Validate signature + expiry
         → Attach user to request context
         → Check permissions (RBAC on project)
         → Proceed or 401/403
```

---

## 8. Project Structure

```
powerscape/
├── frontend/                    # React + TypeScript app
│   ├── src/
│   │   ├── components/          # Reusable UI
│   │   │   ├── timeline/        # TimelineView, ProjectBar, DependencyArrow
│   │   │   ├── projects/        # ProjectDetail, ProjectHeader
│   │   │   ├── tasks/           # TaskCard, TaskList
│   │   │   ├── checklist/       # ChecklistPanel, EisenhowerMatrix
│   │   │   ├── stakeholders/    # StakeholdersPanel, ProjectStakeholders,
│   │   │   │   │               #   TaskStakeholders, StakeholderBadge
│   │   │   ├── auth/            # LoginForm, SSOButton
│   │   │   └── shared/          # Modal, Tooltip, Avatar, Badge
│   │   ├── hooks/               # Custom React hooks
│   │   │   ├── useTimeline.ts
│   │   │   ├── useAutoShift.ts
│   │   │   ├── useStakeholders.ts
│   │   │   └── useAuth.ts
│   │   ├── stores/              # Zustand stores
│   │   │   ├── projectStore.ts
│   │   │   ├── taskStore.ts
│   │   │   └── uiStore.ts
│   │   ├── queries/             # TanStack Query hooks
│   │   │   ├── useProjects.ts
│   │   │   ├── useTasks.ts
│   │   │   ├── useStakeholders.ts
│   │   │   └── useAuth.ts
│   │   ├── api/                 # API client
│   │   │   ├── client.ts
│   │   │   └── endpoints.ts
│   │   ├── lib/                 # Utilities
│   │   │   ├── eisenhower.ts
│   │   │   ├── scheduler.ts
│   │   │   ├── stakeholders.ts   — resolve inheritance (project → task)
│   │   │   └── animations.ts
│   │   ├── types/               # TypeScript types
│   │   │   ├── project.ts
│   │   │   ├── task.ts
│   │   │   ├── stakeholder.ts  — StakeholderRole, StakeholderAssignment
│   │   │   └── index.ts
│   │   ├── styles/              # Tailwind config, global CSS
│   │   └── App.tsx
│   ├── vite.config.ts
│   ├── tailwind.config.ts
│   └── package.json
│
├── backend/                     # Node.js / Fastify server
│   ├── src/
│   │   ├── routes/              # Route handlers
│   │   │   ├── auth.ts
│   │   │   ├── projects.ts
│   │   │   ├── tasks.ts
│   │   │   └── team.ts
│   │   ├── middleware/          # Auth, validation, error handling
│   │   │   ├── auth.ts
│   │   │   └── errorHandler.ts
│   │   ├── services/            # Business logic
│   │   │   ├── scheduler.ts     # Auto-shift engine
│   │   │   ├── authService.ts
│   │   │   └── projectService.ts
│   │   ├── db/                  # Database layer
│   │   │   ├── sqlite.ts        # Connection, migrations
│   │   │   └── queries.ts       # SQL queries
│   │   └── index.ts
│   ├── package.json
│   └── tsconfig.json
│
├── schema/
│   └── powerscape.sql           # Full DDL with indexes
│
├── docs/
│   ├── PROJECT_PLAN.md          # This file
│   └── API_SPEC.md              # Detailed API documentation
│
├── tests/
│   ├── backend/                 # Backend unit + integration tests
│   └── frontend/                # Component + E2E tests
│
├── frontend/
│   ├── Dockerfile               # Frontend multi-stage build
│   └── ...
├── backend/
│   ├── Dockerfile               # Backend multi-stage build
│   └── ...
├── docker-compose.yml           # Local dev + production (health checks)
├── docker-compose.prod.yml      # Production overrides (resource limits, etc.)
├── package.json                 # Workspace root (monorepo)
├── tsconfig.json
└── README.md
```

---

## 9. Development Phases

### Phase 1: Foundation (Weeks 1–3)

- [ ] Scaffold monorepo (frontend + backend)
- [ ] Set up SQLite schema, migrations
- [ ] Implement user registration / login (local)
- [ ] Build JWT auth middleware
- [ ] Create basic project CRUD API
- [ ] Scaffold React app with Tailwind + Radix UI
- [ ] Implement sidebar + navigation shell

**Deliverable**: Users can register, log in, and create/read/update/delete projects.

### Phase 2: Timeline & Dependencies (Weeks 4–7)

- [ ] Build TimelineView with React Flow / SVG
- [ ] Implement draggable project bars
- [ ] Build dependency graph (add/edit/remove links)
- [ ] Implement auto-shift engine (BFS downstream recalculation)
- [ ] Add visual dependency arrows
- [ ] Circular dependency detection

**Deliverable**: Drag a project and see dependents shift automatically with animation.

### Phase 3: Tasks & Checklists (Weeks 8–10)

- [ ] Task CRUD within projects
- [ ] Task assignment (owner selection)
- [ ] Checklist items per task
- [ ] Eisenhower quadrant classification UI
- [ ] Drag-to-reclassify between quadrants

**Deliverable**: Full task + checklist management with Eisenhower matrix.

### Phase 4: Microsoft Entra SSO (Weeks 11–12)

- [ ] Register app in Azure Portal (obtain client ID, tenant ID)
- [ ] Implement OIDC authorize + callback flow
- [ ] Link Entra users to local accounts
- [ ] Add SSO button to login page
- [ ] Test with multiple Entra tenants

**Deliverable**: Users can sign in via Microsoft Entra SSO.

### Phase 5: Polish & Animations (Weeks 13–14)

- [ ] Motion.dev spring animations on timeline
- [ ] Staggered dependent project shifts
- [ ] Micro-interactions (hover, click, completion)
- [ ] Dark mode theming
- [ ] Responsive design (tablet, mobile)
- [ ] Keyboard shortcuts

**Deliverable**: A polished, delightful user experience.

### Phase 6: Testing & Launch Prep (Weeks 15–16)

- [ ] Backend unit tests (services, auth)
- [ ] Integration tests (API endpoints)
- [ ] Frontend component tests (React Testing Library)
- [ ] E2E tests (Playwright)
- [ ] Performance audit (Lighthouse)
- [ ] Accessibility audit (axe-core, keyboard nav)
- [ ] Documentation (README, API docs, user guide)
- [ ] Dockerfile for frontend (multi-stage, non-root user)
- [ ] Dockerfile for backend (multi-stage, non-root user, volume for SQLite)
- [ ] docker-compose.yml (local dev + production with health checks)
- [ ] docker-compose.prod.yml (resource limits, restart policies)
- [ ] Containerized end-to-end test: `docker compose up` → full app running

**Deliverable**: Production-ready app with tests, docs, and a single `docker compose up` command that runs everything.

---

## 10. Risk Register

| Risk | Impact | Likelihood | Mitigation |
|------|--------|------------|------------|
| SQLite concurrency limits | Medium | Low | Use WAL mode; if team > 5 concurrent users, switch to libsql/Turso |
| Circular dependencies | High | Medium | Detect and block on creation; show clear error |
| Animation performance with many projects | Medium | Medium | Virtualize timeline; cap visible window; use `will-change` |
| Entra SSO configuration complexity | Medium | High | Provide clear setup wizard; fallback to local auth |
| Auto-shift cascading too far | High | Low | Cap recursion depth; show "this will affect N projects" before confirming |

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
- [ ] **Cloud sync** — Optional hosted backend (libsql/Turso)
- [ ] **Reporting** — Burndown charts, velocity, resource allocation
- [ ] **Templates** — Pre-built project templates
- [ ] **Integrations** — GitHub, Jira, Slack webhooks
- [ ] **Mobile app** — React Native wrapper
- [ ] **Custom views** — User-defined dashboard widgets
- [ ] **File attachments** — Attach documents/images to tasks
- [ ] **Time tracking** — Log actual hours per task

---

*Last updated: 2026-10-26*
