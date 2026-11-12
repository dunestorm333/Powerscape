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
backend           Fastify + postgres.js API (also serves the built frontend in production)
frontend          React 19 + Vite SPA
scripts           Shell helpers for local work, run through the npm scripts that wrap them
```

## Development

Requires Node.js 22 or newer and Docker (for the Postgres database).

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

`npm run dev` first starts the Compose `postgres` service (`npm run db`), published on
`localhost:5432`, and the API uses it unless `DATABASE_URL` says otherwise. Data lives in the
`postgres-data` volume. The Vite dev server proxies `/api` to the API on port 8080 (`API_PORT`).

To fill a database with a realistic sample workspace (eight users, six projects across every
status, phases and dependencies, tags, linked sub-tasks, personal boards, the shared backlog,
invitations and notifications; password `Password123`):

```bash
npm run seed
```

It refuses a database that already has users; add `-- --force` to empty it first. Pass another
connection string with `DATABASE_URL`, or to the workspace script:

```bash
DATABASE_URL=postgres://powerscape:powerscape@localhost:5432/powerscape_test npm run seed -- --force
npm run seed -w @powerscape/backend -- postgres://powerscape:powerscape@localhost:5432/powerscape_test
```

Replace the example URL with your own. `postgres://...` by itself is only a placeholder and fails
with `ENOTFOUND`, because the host is literally `...`.

Other commands:

```bash
npm test
```

The backend tests run on [PGlite](https://pglite.dev) (Postgres in WebAssembly) in-process, with
a fresh database per test file, so they need no server. Set `TEST_DATABASE_URL` to a Postgres
server's URL to run them there instead; CI does both.

```bash
npm run typecheck
```

```bash
npm run build
```

```bash
npm run docker:rebuild
```

Stops the Compose stack and starts it again with a fresh image build (`docker compose down`, then
`up --build -d`), for when the running container is behind the code. The script itself is
`scripts/force-docker-rebuild.sh`.

## Production (Docker)

```bash
SESSION_SECRET=$(openssl rand -hex 32) POSTGRES_PASSWORD=$(openssl rand -hex 16) INITIAL_ADMIN_EMAIL=you@example.com \
  docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

This starts Postgres (in the `postgres-data` volume) and the app, which waits for the database to
be healthy. The app listens on port 8080. Look for the first-admin sign-up link in
`docker compose logs app`.

- The app needs `DATABASE_URL` (a Postgres connection string) and refuses to start, with a
  message saying why, when it is missing or the database can't be reached. `DATABASE_POOL_SIZE`
  sets the connections per instance (default 10). Migrations run on startup.
- `APP_ENV` says which environment an instance is (`development`, `staging` or `production`,
  defaulting from `NODE_ENV`). Anything but production shows the environment in red under the
  app name in the header, so a staging deployment is never mistaken for the real thing. The same
  image serves both: only the variable differs.
- The app keeps no state of its own, so it can run as several replicas behind a load balancer
  and be updated with rolling updates. The reminder job and the expired-session purge (which also
  clears used and expired password-reset links) run on one
  instance at a time (a Postgres advisory lock). Login rate limits are counted per instance.
- Back up the database with `pg_dump`, or use your provider's managed backups:

  ```bash
  docker compose exec -T postgres pg_dump -U powerscape -Fc powerscape > powerscape.dump
  docker compose exec -T postgres pg_restore -U powerscape -d powerscape --clean --if-exists < powerscape.dump
  ```

- Set `PUBLIC_URL` to the address users visit (e.g. `https://powerscape.example.com`); it is
  used for invitation links and cross-origin request checks. Sessions use `Secure` cookies
  when it starts with `https://`.
- Behind a reverse proxy, set `TRUST_PROXY=1` so rate limiting sees client IPs.

### Email (invitations and password resets)

Email is optional. With neither `SMTP_HOST` nor `MAIL_FROM` set the app sends nothing:
invitations are handed to you as a link to copy, and password resets only work through a link
an admin passes on. Setting exactly one of the two stops the app at startup, naming the other.

```bash
SMTP_HOST=smtp.sendgrid.net SMTP_PORT=587 SMTP_USER=apikey SMTP_PASSWORD=<key> \
MAIL_FROM="Powerscape <powerscape@example.com>" docker compose up -d
```

- **Choose a provider** — any SMTP relay works (SES, Postmark, SendGrid, Mailgun, or your own
  mail server). Set `SMTP_SECURE=1` for an implicit-TLS connection (usually port 465); leave it
  unset for STARTTLS (usually 587), which nodemailer uses whenever the server offers it.
  `SMTP_USER`/`SMTP_PASSWORD` are only needed when the relay asks for auth; a password without a
  user is refused at startup, as half a configuration.
- **Emailed links come from `PUBLIC_URL`**, so set it to the address users actually visit before
  turning mail on; nobody should receive a link to `localhost`.
- **Authenticate the sender domain**: publish **SPF** (include the provider's sending servers),
  enable **DKIM** signing (the provider gives you the keys to publish), and set a **DMARC** record
  (`_dmarc.example.com`, e.g. `v=DMARC1; p=none; rua=mailto:dmarc@example.com` to start). Use the
  MAIL_FROM domain itself — sending `example.com` mail from a `sendgrid.net` address lands in
  spam. The provider's own onboarding wizard walks through the three DNS entries.
- **Let SMTP out**: the container must reach the relay, usually port 587 or 465 outbound. A
  provider network policy or firewall that blocks outbound 25/587/465 silently turns every send
  into a failed `emailError` on the admin's screen, so allow the relay host through before
  expecting mail. Providers commonly block port 25; prefer 587/465.
- **Troubleshooting**: a failed send never rolls back the invitation or the reset — the admin's
  screen shows *why* and still gives the link to pass on. The links themselves are never written
  to the logs.
