# Powerscape

A roadmap-first project management app: projects on a timeline, linked by dependencies,
where moving one project automatically shifts everything downstream.

See [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md) for the full plan and roadmap.

## What works today

Phases 1–3 of the plan (except phase escalation):

- Invite-only accounts with server-side sessions (local email + password)
- Projects with owners, members (viewer / editor / admin), colours, status and pinning
- Timeline (week / month / quarter) with drag-to-reschedule and a live preview of dependent shifts
- Dependencies (finish→start, start→start, finish→finish, with lag/lead) and cycle detection
- Auto-shift that respects every predecessor, never moves pinned or completed projects, and
  asks for confirmation before moving others
- Project focus view: opening a project shows its phases as checklists of dated tasks, with an
  inspector and a task detail sheet
- Phases with a start date, an end that follows their last task, progress bars and a project
  roll-up; drag tasks within and between phases
- Phase dependencies (finish→start) with blocked state, a To-do gate, and confirmed shifting
  of dependent phases and the project end
- A floating action dock on the roadmap and board: Pin takes a task over and pins it in its
  owner's sidebar, Backlog moves it to a workspace-wide shared backlog, Delegate reassigns it, and
  Eliminate deletes it; a Due today / Overdue status from each task's reminder
- Project subscribers with task-level add/exclude overrides
- In-app notifications (bell with unread count) for milestones, unblocked phases and overdue tasks
- Timeline bars filled to progress, expandable phase sub-bars and "behind" markers
- Undo for moves, dependency changes and phase/task edits
- Light, dark and device themes saved per user
- Admin settings: invitations, roles, deactivation
- A personal board (a private project shown like the roadmap detail, minus phase links) with
  undoable moves to and from the roadmap; a shared backlog grid with its own workspace order and
  move actions; coloured task tags; filters by tags, completion and member; a Team Overview of
  per-user workload; and a header Search HUD

Phase escalation and Microsoft Entra SSO are still to come.

## Repository layout

```
packages/shared   Types, Zod schemas, working calendar, the auto-shift scheduler, and phase,
                  due-status and subscriber rules
backend           Fastify + better-sqlite3 API (also serves the built frontend in production)
frontend          React 19 + Vite SPA
```

## Development

Requires Node.js 22 or newer.

```bash
npm install
```

```bash
cp .env.example .env
```

Set `INITIAL_ADMIN_EMAIL` in `.env`, then start everything:

```bash
npm run dev
```

Open http://localhost:5173. On first start the API prints a sign-up link for the first
admin in the terminal. After that, invite people from **Settings**.

The Vite dev server proxies `/api` to the API on port 8080 (`API_PORT`). Data is stored in
`./data/powerscape.db`.

Other commands:

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run build
```

## Production (Docker)

```bash
SESSION_SECRET=$(openssl rand -hex 32) INITIAL_ADMIN_EMAIL=you@example.com docker compose up -d --build
```

The app listens on port 8080. Look for the first-admin sign-up link in `docker compose logs`.

- Run **one** replica only, on local block storage (not NFS/SMB): SQLite allows a single
  writer process and its WAL mode doesn't work on network filesystems.
- Update with stop-then-start (Kubernetes `strategy: Recreate`), never rolling updates.
- Backups are written daily to `/data/backups` (newest 7 kept) using SQLite's online backup API.
- Set `PUBLIC_URL` to the address users visit (e.g. `https://powerscape.example.com`); it is
  used for invitation links and cross-origin request checks. Sessions use `Secure` cookies
  when it starts with `https://`.
- Behind a reverse proxy, set `TRUST_PROXY=1` so rate limiting sees client IPs.
