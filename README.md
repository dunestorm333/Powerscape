# Powerscape

A roadmap-first project management app: projects on a timeline, linked by dependencies,
where moving one project automatically shifts everything downstream.

See [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md) for the full plan and roadmap.

## What works today

Phases 1 and 2 of the plan:

- Invite-only accounts with server-side sessions (local email + password)
- Projects with owners, members (viewer / editor / admin), colours, status and pinning
- Timeline (week / month / quarter) with drag-to-reschedule and a live preview of dependent shifts
- Dependencies (finish→start, start→start, finish→finish, with lag/lead) and cycle detection
- Auto-shift that respects every predecessor, never moves pinned or completed projects, and
  asks for confirmation before moving others
- One-click undo for moves and dependency changes
- Admin settings: invitations, roles, deactivation

Tasks, checklists, the Eisenhower matrix, stakeholders, notifications, the other views and
Microsoft Entra SSO are later phases.

## Repository layout

```
packages/shared   Types, Zod schemas, working calendar and the auto-shift scheduler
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
