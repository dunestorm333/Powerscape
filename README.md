# Powerscape

A roadmap-first project management app for teams who think in timelines and dependencies.
Projects sit on a timeline and are linked to each other, so moving one shows you everything
downstream that has to move with it, and moves it once you confirm. Inside each project, work is
organised into dated phases of tasks on a Kanban-style canvas.

Powerscape is self-hosted: one stateless app container and one Postgres database.

The design and the decisions behind it are in [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md).

## What it's great for

- **Planning work that depends on other work.** Link projects and phases, and a slipped date
  shows its knock-on effect before you commit to it.
- **Seeing a whole portfolio at once.** One roadmap shows every project's dates, progress, phases
  and which ones are behind or overdue.
- **Keeping plans honest.** Progress comes from the tasks that are done, and phases that fall
  behind or run overdue are flagged, so the roadmap reflects the work without anyone updating
  it by hand.
- **Small and medium teams that want their data in-house.** It runs from one
  `docker compose up`, with invite-only accounts and no external services required.
- **Mixing team and personal work.** Each person has a private board, and tasks move between it,
  the shared backlog and the roadmap.

## Features

### Roadmap

- A timeline of projects at week, month, quarter or half-year zoom, with bars filled to each
  project's progress and expandable rows for its phases
- Drag to reschedule, with a live preview of the projects that will shift
- Dependencies between projects (finish→start, start→start, finish→finish, with lag or lead in
  working days), drawn as chains you can drag to connect, with cycle detection
- Auto-shift that respects every predecessor, only pushes a project later when a link requires
  it, never moves pinned or completed projects, and asks for confirmation before moving others
- All durations and shifts counted in working days
- A move lock to prevent accidental drags

### Projects and phases

- Projects with an owner, members (viewer, editor or admin), a colour, a status (planning,
  active, completed or archived) and date pinning
- A project focus view that opens over the roadmap and shows the project's phases as columns
  (Horizontal), rows (Vertical) or whichever fits the window (Auto)
- Phases with their own dates and progress bars that roll up to the project
- Phase dependencies: a phase stays locked, and its tasks can't leave To do, until the whole
  chain before it is done; a later end date shifts dependent phases after confirmation
- A Schedule calendar for setting a project's dates and all its phase dates in one place
- Phase escalation: Behind and Overdue badges, and a notification to the project owner when a
  phase becomes overdue

### Tasks

- Tasks with an owner, a status (To do, In progress, Review, Done), coloured tags, and an
  optional reminder that drives Due today and Overdue markers
- Rich-text descriptions with image attachments (PNG, JPEG, GIF or WebP, up to 10 MB each)
- Sub-tasks that can be reordered, promoted to tasks, dragged into and out of other tasks, and
  created by pasting a checklist; a task can't be completed while a sub-task is open
- Links between two tasks that share one sub-task list
- Drag tasks within and between phases, and drag tag or member chips onto a task to tag or
  assign it
- A floating action dock: Pin (take the task and pin it in your sidebar), Backlog, Delegate,
  My board, Roadmap and Eliminate
- A task sheet beside the canvas with every action from the card's menu
- Undo for moves, dependency changes, and phase and task edits
- Activity logs: who changed what and when, at the bottom of each task sheet and of a project's
  Details tab, with undone actions marked

### Boards beyond the roadmap

- **My board**: a private board per person, laid out like a project, with undoable moves to and
  from the roadmap
- **Shared Backlog**: a workspace-wide grid of unscheduled tasks with its own order
- **Team**: an overview of each person's workload
- **Archived**: archived projects and tasks, which can be restored or deleted for good
- The same Completion, Tags and Members filters on every board

### Search and navigation

- A header search bar with scopes (the current view, All, Backlog), result filters by member,
  tag, project and phase, opened with `Ctrl+F` or `/`
- Keyboard shortcuts: `g` then a key to go to any sidebar page, `n` for a new project, `?` for
  the list
- A breadcrumb and a collapsible sidebar with your pinned tasks

### Notifications

- Project subscribers (reviewer, approver, notify or cc) with per-task additions and exclusions
- Notifications for project milestones, unblocked phases, overdue phases, assignments,
  subscriptions, and tasks that are almost due, due and overdue
- In-app delivery through the header bell and, when mail is configured, by email, with a
  separate In-app and Email switch for each notification type

### Accounts and administration

- Invite-only local accounts (email and password) with server-side sessions
- Invitations and password resets by email, or as links to copy when no mail server is set up
- Admin settings for invitations, roles and deactivating users
- A Profile page for the accent colour, the light, dark or device theme, changing your password
  and the master email switch
- Full editing on desktop and tablet; read-only views on mobile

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
npm run lint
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
