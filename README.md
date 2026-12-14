<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="frontend/public/app-icon.png">
    <img src="frontend/public/app-icon-light.png" alt="Powerscape app icon" width="128" height="128">
  </picture>
</p>

<h1 align="center">Powerscape</h1>

A roadmap-first project management app for teams who think in timelines and dependencies.
Projects sit on a timeline and are linked to each other, so moving one shows you everything
downstream that has to move with it, and moves it once you confirm. Inside each project, work is
organised into dated phases of tasks on a Kanban-style canvas.

Powerscape is self-hosted: one app container, whose only state on disk is the uploaded images,
and one Postgres database.

![The roadmap: projects on a timeline with their phases, members, tags and a dependency chain](docs/showcase_screenshots/roadmap.png)

## Screenshots

| | |
| --- | --- |
| ![A project's phases as columns, with dependencies, progress and sub-tasks](docs/showcase_screenshots/project-phases.png) | ![The task panel open beside a project's phases](docs/showcase_screenshots/task-panel.png) |
| **Project focus view**: phases side by side, each with its dates, progress and the phases it waits on or unlocks | **Task panel**: edit a task over the canvas without losing your place |
| ![The Schedule calendar for a project and its phases](docs/showcase_screenshots/schedule-calendar.png) | ![A pinned, overdue task opened from the sidebar](docs/showcase_screenshots/pinned-task.png) |
| **Schedule**: set a project's dates and every phase's in one calendar, in working days | **Pinned tasks**: pin a task to the sidebar and open it over any page; reminders flag it overdue |
| ![The Team overview of each person's workload](docs/showcase_screenshots/team-overview.png) | ![The sign-in page](docs/showcase_screenshots/sign-in.png) |
| **Team**: each person's open, done and overdue tasks, by project | **Invite-only sign-in** to your own self-hosted instance |

## Documentation

- [User guide](docs/user-guide.md): using Powerscape, from the roadmap to search, shortcuts and
  archiving
- [REST API](docs/api.md): every endpoint, with authentication, permissions and errors
- [MCP server](#mcp-server) (below): the tools an AI assistant gets
- Deployment: [Production (Docker)](#production-docker), [Backups](#backups) and
  [Restoring](#restoring), [Email](#email-invitations-and-password-resets)
- [Accessibility audit](docs/accessibility-audit.md) and
  [performance audit](docs/performance-audit.md)
- [End-to-end tests](e2e/README.md)
- The design and the decisions behind it: [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md); the phases
  already built: [docs/PROJECT_PLAN_ARCHIVE.md](docs/PROJECT_PLAN_ARCHIVE.md)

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
  the backlog, the Team Board and the roadmap.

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
- A move lock (on by default) to prevent accidental drags
- Project tags and Members filters, whose chips can be dragged onto a project

### Projects and phases

- Projects with an owner, members (viewer, editor or admin), project tags (the primary one sets
  its colour), a status (planning, active, completed or archived) and date pinning
- A project focus view that opens over the roadmap and shows the project's phases side by side as
  columns (Vertical), as rows (Horizontal), or whichever fits the window (Auto)
- Phases with their own dates and progress bars that roll up to the project; new phases start
  unscheduled until an owner or admin dates them
- Phase dependencies: a phase stays locked, and its tasks can't leave To do, until the whole
  chain before it is done; a later end date shifts dependent phases after confirmation
- A Schedule calendar for setting a project's dates and all its phase dates in one place
- Phase escalation: Behind and Overdue badges, and a notification to the project owner when a
  phase becomes overdue
- Archive a whole phase with its tasks, and restore it in place from the Archived page

### Tasks

- Tasks with an owner, a status (To do, In progress, Review, Done), a priority (Low, Medium or
  High), coloured tags, and an optional reminder that drives Due today and Overdue markers
- Rich-text descriptions with image attachments (PNG, JPEG, GIF or WebP, up to 10 MB each)
- Sub-tasks that can be reordered, promoted to tasks, dragged into and out of other tasks, and
  created by pasting a checklist; a task can't be completed while a sub-task is open
- Links between two tasks that share one sub-task list
- Blockers: a task can wait on other tasks or on a whole phase, across projects and boards
- Comments with Markdown, @mentions and `!` references to other tasks; a parent's thread includes
  its sub-tasks' comments
- Drag tasks within and between phases, and drag tag, member or priority chips onto a task to tag,
  assign or prioritise it
- A floating action dock: Pin (take the task and pin it in your sidebar), Backlog, Delegate,
  Personal Board, Team Board, Roadmap, Archive and (with Shift) Eliminate
- A task panel that opens over the canvas, with every action from the card's menu; rename a task
  in place from its right-click menu; duplicate it; Share copies a link that opens the task on its
  own board
- Undo for moves, dependency changes, archiving, and phase and task edits
- Activity logs: who changed what and when, at the bottom of each task panel and of a project's
  details, with undone actions and changes made through MCP marked

### Boards beyond the roadmap

- **Personal Board**: a private board per person, laid out like a project, with undoable moves to and
  from the roadmap
- **Team Board**: every unscheduled phase of the workspace on one canvas, the board's own shared
  columns first, then each project's undated phases; a column can be linked to a project
- **Backlog**: a workspace-wide grid of unscheduled tasks with its own order
- **Team**: an overview of each person's workload
- **Archived**: archived projects, phases and tasks, which can be restored, or deleted for good by
  workspace admins and the Global Admin (and by each person on their own Personal Board)
- The same Completion, Priority, Tags and Members filters on every board, remembered per person

### Search and navigation

- A header search bar over tasks, projects, phases, tags and members, opened with `Ctrl+F` (the
  current view) or `/` (All), with scopes (All, Roadmap, Personal Board, Backlog, Team Board; `Ctrl+0`
  to `Ctrl+4`) and filter chips by member, tag, project, phase, completion and priority
- Prefixes: `@` members, `&` tags, `%` projects, `!` tasks, `,` open, `.` complete, `$h`/`$m`/`$l`
  priority, and `#<id>` to jump to a task in any of your workspaces
- Keyboard shortcuts: `g` then a key to go to any sidebar page, `n` for a new task on a board or a
  new project elsewhere, `?` for the list
- A breadcrumb, a workspace switcher, and a collapsible sidebar with your pinned tasks, which open
  in a panel over the current page

### Notifications

- Project subscribers (reviewer, approver, notify or cc) with per-task additions and exclusions
- Notifications for project milestones, unblocked phases, overdue phases, schedule conflicts,
  assignments, subscriptions, mentions, and tasks that are almost due, due and overdue
- In-app delivery through the header bell (and the browser's notifications) and, when mail is
  configured, by email, with a separate In-app and Email switch for each notification type
- Live updates: other people's changes appear without reloading

### Accounts, workspaces and administration

- Invite-only local accounts (email and password) with server-side sessions
- Invitations and password resets by email, or as links to copy when no mail server is set up
- Workspaces: separate sets of projects, tags, backlog and Team Board, each with its own
  members; one person can belong to several
- Roles: one Global Admin (the Global settings, every workspace and project, users and
  invitations), workspace admins (their workspace's settings, members, invitations, new projects
  and every project in it), and members, whose access to a project follows their project role
  (viewers read, editors change tasks and comment, owners and project admins reschedule)
- A Profile page for your name, accent colour, email address, password, notification preferences,
  Experimental features and personal API keys; the light, dark or device theme is in the header
- Full editing on desktop and tablet; read-only views on mobile

## MCP server

An AI assistant or other [MCP](https://modelcontextprotocol.io) client can work with Powerscape
through its MCP server, as the user whose personal API key it holds:

- **Endpoint**: `POST <PUBLIC_URL>/mcp` on the app's own server and port (Streamable HTTP,
  stateless, JSON responses; no SSE stream).
- **Auth**: `Authorization: Bearer psk_...`, a personal API key from the Profile page. Keys work
  only on this endpoint (the REST API refuses them), never set a cookie, and a signed-in browser
  session doesn't count here. A revoked or expired key, or one whose user is deactivated, gets
  401. Calls are rate-limited per key, and every change is recorded as the key's user, marked
  with an MCP badge in the activity logs (its tooltip names the key; plain-text sentences say
  "via *key name*").
- **Access**: every tool sees and changes only what the key's user can in the app. A read-only key
  gets only the read tools. There are no tools for users, invitations, password resets, settings,
  workspaces' membership, project members or API keys, and nothing deletes or undoes.

Read tools (lists are paged with `limit`/`offset`, or a cursor where the app pages by one). Owner,
user filter and subscriber fields accept `"me"` for the key's user. The move previews are read
tools too, so a read-only key can call them:

| Tool | Returns |
| --- | --- |
| `whoami` | The key's user, the key, and your workspaces with the current one |
| `list_workspaces` | Your workspaces, your role in each, and which one is current |
| `list_projects`, `get_project` | Roadmap projects (filter by name, status, tags, owner, pinned, archived) and one project with its links and members, plus its phases and tasks with `include` |
| `list_phases` | A project's phases with dates, progress, blocked state and phase dependencies |
| `list_tasks`, `get_task` | Tasks by project, phase, owner, tags, status or due status, with sub-tasks, tags and owner (`compact` for leaner results); one task in full, with its latest comments when `includeComments` is set |
| `get_my_board`, `get_backlog`, `list_pinned_tasks` | Your Personal Board, the backlog and your Pinned list |
| `get_team_board` | The workspace's Team Board: its own columns, then every project's unscheduled phases, with their tasks |
| `list_schedule` | Projects, phases and task reminders in a date range |
| `search` | The Search HUD, with its scopes and filters |
| `list_tags`, `list_project_tags` | The workspace's task tags, and its project tags |
| `list_project_members`, `list_project_subscribers`, `list_task_subscribers` | Who is on a project, and who is subscribed to a project or task |
| `list_notifications` | Your notifications |
| `list_archived` | The Archived page's projects, phases and tasks |
| `get_task_activity`, `get_project_activity` | Activity logs with undone state and source, Include tasks and a since/until range |
| `get_task_images` | The images in a task's description (and its sub-tasks'), as image content the model can look at, paged; images over 3.75 MB are listed by URL instead |
| `list_task_comments` | A task's comments — on a parent, the merged timeline with its non-archived sub-tasks', each entry saying where it was written — latest page first (oldest first within it), with mentions, `!` task references and the "via" key |

Write tools (not offered to a read-only key). Each runs the same service as the app, so validation,
undo, auto-shift, notifications and emails behave as they do there, and every change can be undone
from the app with the usual Undo (comments aside, which, as in the app, aren't undoable):

| Tool | Does |
| --- | --- |
| `create_project`, `update_project` | Create a project; change its name, description, colour, status, owner, pin or actual end date |
| `archive_project` | Archive a project, or bring it back with `restore` (project admins) |
| `set_project_tags` | Replace a project's project tags and pick its primary tag (project admins); `update_project` adds or removes a few |
| `preview_project_move`, `apply_project_move` | Move or resize a project, auto-shifting the projects that depend on it |
| `add_project_dependency`, `remove_project_dependency` | Link projects (FS, SS or FF, with lag) and unlink them |
| `set_project_subscriber` | Add, change or (with `remove`) remove a project's subscribers (project admins) |
| `create_phase`, `update_phase`, `reorder_phases` | Add a phase (or a Personal Board column), rename it, reorder them |
| `preview_phase_move`, `apply_phase_move` | Move or resize a phase, pushing dependent phases later |
| `add_phase_dependency`, `remove_phase_dependency` | Make a phase wait on another, or stop |
| `create_task`, `create_tasks` | Create a task (or sub-task) with its sub-tasks and tags in one call, or several tasks at once |
| `update_task`, `update_tasks` | Change title, description, status, priority, owner, pin, reminder, phase or position, and add or remove tags, of one task or several (the same change for all, or each its own) |
| `set_task_blocker` | Make a task wait on another task or on a phase, or (with `remove`) stop |
| `move_to_my_board`, `move_to_backlog`, `move_to_team_board`, `move_to_roadmap` | Move a task (a sub-task alone becomes a task) to your Personal Board, the backlog, the Team Board or a roadmap phase |
| `move_on_team_board` | Move a task between columns of the Team Board, across projects |
| `link_team_board_phase`, `unlink_team_board_phase` | Make a Team Board column a project's last phase, or take a project's unscheduled phase back to the board (project owners and admins) |
| `nest_task`, `promote_task` | Make a task a sub-task, or a sub-task a task |
| `set_task_tags`, `link_tasks`, `unlink_tasks` | Tags, and linked sub-task lists |
| `set_task_subscriber` | Task subscriber overrides, set or (with `remove`) removed |
| `archive_phase` | Archive a phase with all its tasks and sub-tasks, or restore it in place with `restore` (editors) |
| `archive_task` | Archive a top-level task with its sub-tasks, or restore it with `restore` |
| `mark_notifications_read` | Mark your notifications read or unread |
| `add_task_comment` | Comment on a task or sub-task, mentioning people by user id (they must be able to see the task) and optionally carrying `![task:<id>]` references to tasks of the same project (the older `!![task:<id>]` form is still accepted); needs no approval, since a comment changes no task, and can't be edited or deleted here |

Nothing deletes: there is no tool to delete a task, sub-task, phase or project, no Eliminate and no
undo. On top of the app's own permissions, MCP adds these rules:

- **Moves come as preview and apply.** A `preview_*` tool shows what auto-shift would move,
  conflicts, and the tasks whose reminders shift (other users' grouped by owner) without changing
  anything; the `apply_*` tool is refused while the preview's conflicts remain, as in the app.
- **Project and phase dates only for owners and admins.** Through MCP only a project's owner, a
  project admin, the Global Admin or an admin of the project's workspace can change a project's
  or phase's start or end date, directly or through auto-shift: moves, creating a phase, a dependency that shifts dates, the actual end date.
  Editors can still call the previews (which say who can apply), and keep date edits in the app.
  Task reminders are not covered: anyone can set or clear the reminder on their own tasks.
- **Other users' tasks need a separate approval.** A call that would change a task or sub-task
  owned by another user (any field, its tags, links at either end, nesting, subscriber overrides,
  archiving or restoring, reassigning it) is never applied on the first call. It changes nothing
  and returns `approvalRequired` with a summary (the tasks grouped by owner: a count and the first
  few titles, so a bulk change is one summary) and a `confirmation` token. The agent shows the
  summary to the user and, only once they approve it, repeats the call with the token. An approval
  given up front ("no need to ask") doesn't count. Tokens are single-use, belong to the key, expire
  after 10 minutes and fit only the exact call and tasks: reused, expired, another key's, another
  call's or one whose tasks changed owner since is refused, and a fresh summary returned. Your own
  and unowned tasks need no approval, nor do reminders shifted as a side effect of a permitted move
  (the previews list them).

## Repository layout

```
packages/shared   Types, Zod schemas, working calendar, the auto-shift scheduler, and phase,
                  due-status and subscriber rules
backend           Fastify + postgres.js API (also serves the built frontend in production)
frontend          React 19 + Vite SPA
scripts           Shell helpers: the Docker rebuild behind `npm run docker:rebuild`, and the
                  backup and restore drill (scripts/backup-drill.sh)
docs              The user guide, the REST API, the project plan and the audits
e2e               The end-to-end test suite (see e2e/README.md)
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

To test email (invitations, password resets, notification emails) without sending real mail,
start the [Mailpit](https://mailpit.axllent.org) mail catcher:

```bash
npm run mail
```

Then set these in `.env` and restart `npm run dev`:

```bash
SMTP_HOST=localhost
SMTP_PORT=1025
MAIL_FROM=Powerscape <powerscape@localhost>
```

Every email the app sends now appears in the inbox at http://localhost:8025, whatever address
it was sent to. **Settings > Global > Email > Send test email** checks the setup. Messages are
kept in memory only, so they're gone when the container restarts. Under `docker compose up`,
the `app` container reaches it at `SMTP_HOST=mailpit` instead of `localhost`.

To fill a database with a realistic sample workspace (eight users, six projects across every
status, phases and dependencies, tags, linked sub-tasks, personal boards, the backlog,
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

Put the secrets in a `.env` file next to the Compose files, once. Compose reads it for every
command, and `docker-compose.prod.yml` refuses to run any command (`logs`, `stop`, a restore)
without `POSTGRES_PASSWORD` and `SESSION_SECRET`. Keep the file: the database volume keeps the
password it was created with, so a new random one later locks the app out of its own data.

```bash
cat > .env <<EOF
SESSION_SECRET=$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 16)
INITIAL_ADMIN_EMAIL=you@example.com
PUBLIC_URL=https://powerscape.example.com
EOF
chmod 600 .env
docker compose -f docker-compose.prod.yml up -d --build
```

This starts Postgres (in the `postgres-data` volume) and the app, which waits for the database to
be healthy. The app listens on port 8080. Look for the first-admin sign-up link in
`docker compose -f docker-compose.prod.yml logs app`.

> **Deploy production with `docker-compose.prod.yml` on its own.** It is a complete stack, not an
> override. Don't layer it over the development file (`-f docker-compose.yml -f
> docker-compose.prod.yml`): Compose merges the two files' `ports` lists, so the result publishes
> Postgres on `127.0.0.1:5432` as the development stack does, which production never should. Every
> later command takes the same single `-f docker-compose.prod.yml`.

- The app needs `DATABASE_URL` (a Postgres connection string) and refuses to start, with a
  message saying why, when it is missing or the database can't be reached. The Compose files build
  it from `POSTGRES_PASSWORD`. `DATABASE_POOL_SIZE` sets the connections per instance (default
  10). Migrations run on startup.
- `SESSION_SECRET` must be at least 32 characters; the app refuses to start without it.
- `APP_ENV` says which environment an instance is (`development`, `staging` or `production`,
  defaulting from `NODE_ENV`; `docker-compose.prod.yml` sets `production`). Anything but
  production shows the environment in red under the app name in the header, so a staging
  deployment is never mistaken for the real thing. The same image serves both: only the variable
  differs. `docker-compose.stg.yml` is a staging stack that runs beside production on the same
  host (app on 8081, Postgres on `127.0.0.1:5433`), with its own `.env.stg`:
  `docker compose -f docker-compose.stg.yml --env-file .env.stg up -d`.
- Apart from the database, the app's only state is the images uploaded into descriptions, kept in
  the `app-images` volume (`STORAGE_DIR`, `/app/data/images` in the image). It can run as several
  replicas behind a load balancer and be updated with rolling updates when they share that volume
  (one host, or shared storage). The reminder job, the backup job and the expired-session purge
  (which also clears used and expired password-reset links) run on one instance at a time (a
  Postgres advisory lock). Login rate limits are counted per instance.
- The app can back itself up (see [Backups](#backups)). To do it by hand instead, or to use your
  provider's managed backups, dump the database with `pg_dump` and back up the `app-images` volume
  alongside it (the database rows reference the files by name). A hand-made dump restores the same
  way as the app's own (see [Restoring](#restoring)):

  ```bash
  docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U powerscape -Fc powerscape > powerscape.dump
  ```

- Set `PUBLIC_URL` to the address users visit (e.g. `https://powerscape.example.com`); it is
  used for invitation, reset and notification links and for cross-origin request checks. Sessions
  use `Secure` cookies when it starts with `https://`.
- Behind a reverse proxy, set `TRUST_PROXY=1` so rate limiting sees client IPs.
- `WORKSPACE_TIMEZONE` (an IANA zone, default `UTC`) is the time zone the first workspace starts
  with on a new database; change it later under **Settings > Workspace**. `TZ` (default `UTC`) is
  the container's own zone, which the backup schedule is read in. The Compose files pass both,
  and `TRUST_PROXY`, through to the app.

### Backups

The app can take its own backups on a schedule. They are off until you set `BACKUPS_ENABLED=true`
(in `.env`, then `docker compose -f docker-compose.prod.yml up -d`), so existing deployments change
nothing until they opt in.

| Variable | Default | Meaning |
| --- | --- | --- |
| `BACKUPS_ENABLED` | `false` | Turns the schedule on. An admin can still press **Back up now** with it off. |
| `BACKUP_SCHEDULE` | `0 2 * * *` | Five-field cron expression, read in the container's time zone (UTC unless `TZ` is set). |
| `BACKUP_KEEP_N_VERSIONS` | `7` | How many runs to keep (at least 1); older ones are deleted. |
| `BACKUP_DIR` | `/app/backups` | Where the files are written: the `app-backups` volume. |

With backups on, an invalid count or schedule stops the app at startup with a message saying why.

Each run writes two files to `BACKUP_DIR`, named with one UTC timestamp:

- `powerscape-db-<timestamp>.zip` holds `powerscape.dump`, a custom-format `pg_dump` of the database.
- `powerscape-attachments-<timestamp>.zip` holds the uploaded attachment files, with their paths.
  An instance without attachments still gets an (empty) archive, so every run is a pair.

Files are written under a temporary name and renamed when complete, so a failed run leaves no
file that looks like a backup and never touches earlier ones. After a successful run only the
newest `BACKUP_KEEP_N_VERSIONS` pairs are kept; other files in the folder are left alone. The job
runs inside the app server; with several replicas one of them runs each backup, so they must share
the `app-backups` volume (as they share `app-images`). The image contains `pg_dump` at Postgres
version 18, the same as the Compose database. Each zip uses the classic zip format, so a run fails
(and says so) when either archive would pass 4 GiB or 65,535 files. The Global Admin sees the
schedule, the kept backups and the last result, and can start a run, under **Settings > Global >
Backups** (`GET /api/backups`, `POST /api/backups/run`). A failed run is shown there and in the
server log; nobody is emailed.

The app neither downloads nor deletes backups, and the volume is not itself an off-site backup:
copy the files elsewhere as well, for example with

```bash
docker compose -f docker-compose.prod.yml cp app:/app/backups/powerscape-db-<timestamp>.zip .
docker compose -f docker-compose.prod.yml cp app:/app/backups/powerscape-attachments-<timestamp>.zip .
```

#### Restoring

Restoring is manual and replaces all the current data: every table, and every file in the
`app-images` volume. Restore a pair (the same `<timestamp>`) into the same app version that made
it, or a newer one: the app runs any newer migrations when it starts. From 1.0 that holds for
backups made by 0.14.5.0 or later; restore an older backup into 0.15.0.0 first and start it once.
The commands below run in the
app image, which has `unzip`, `psql` and `pg_restore` (Postgres 18), and see the backup volume at
`/app/backups`. They work on the stack that made the backup and on a freshly deployed one; on a
fresh stack, deploy it as above first. Use the Compose file and env file of the stack you restore
into (`-f docker-compose.prod.yml` here; `-f docker-compose.stg.yml --env-file .env.stg` for
staging, or plain `docker compose` for the development stack).

```bash
# 0. If the pair isn't in this stack's backup volume yet (a copy from elsewhere), put it there.
docker compose -f docker-compose.prod.yml cp powerscape-db-<timestamp>.zip app:/app/backups/
docker compose -f docker-compose.prod.yml cp powerscape-attachments-<timestamp>.zip app:/app/backups/

docker compose -f docker-compose.prod.yml stop app

# 1. Empty the database and load the dump into it, in one transaction that stops at the first error.
docker compose -f docker-compose.prod.yml run --rm --no-deps app sh -c \
  'unzip -p /app/backups/powerscape-db-<timestamp>.zip powerscape.dump > /tmp/powerscape.dump &&
   psql -q -v ON_ERROR_STOP=1 -d "$DATABASE_URL" -c "SET client_min_messages = warning; DROP SCHEMA public CASCADE; CREATE SCHEMA public;" &&
   pg_restore --no-owner --no-acl --exit-on-error --single-transaction -d "$DATABASE_URL" /tmp/powerscape.dump'

# 2. Replace the attachments with the archive's.
docker compose -f docker-compose.prod.yml run --rm --no-deps app sh -c \
  'find /app/data/images -mindepth 1 -delete &&
   unzip -o /app/backups/powerscape-attachments-<timestamp>.zip -d /app/data/images'

docker compose -f docker-compose.prod.yml up -d app
```

Step 1 empties the database first rather than using `pg_restore --clean`: `--clean` drops only
what the dump contains, so anything else (such as a table a newer version added) would survive,
block the drops, and leave a mix of old and new rows behind while `pg_restore` carries on. With
`--exit-on-error --single-transaction` a failed restore stops with an error and loads nothing;
fix the cause and run step 1 again before starting the app. `--no-owner --no-acl` lets the dump
load into a database whose user has another name.

Everyone signs in again with the passwords, API keys and workspaces in the backup; accounts and
data created since are gone. Settings > Global > Backups also lists any pair you copied in, and
counts it towards `BACKUP_KEEP_N_VERSIONS`.

Without Docker, do the same by hand: unzip both files; run the `psql` and `pg_restore` commands of
step 1 against your database's URL with `powerscape.dump`; empty `STORAGE_DIR` and unzip the
attachments into it; then start the app. The dump is in custom format, so it loads with
`pg_restore`, not `psql`. To restore only the database (for example, to refresh a staging
instance from a production backup), run steps 0 and 1 alone; images missing from that instance's
volume then show as broken until their files are copied too.

To check the result, count the rows of a table or two, and sign in:

```bash
docker compose -f docker-compose.prod.yml exec postgres psql -U powerscape -d powerscape -c 'SELECT count(*) FROM tasks'
```

`scripts/backup-drill.sh` rehearses all of this end to end: it fills a throwaway stack through the
API, presses **Back up now**, restores the pair into a second, fresh stack with the commands above,
and compares row counts, migrations, entities read through the API, image bytes, sign-in and an
API key. It runs on its own Compose projects and ports (38080 and 38081) and removes them
afterwards (`KEEP=1` leaves them running; `scripts/backup-drill.sh down` removes them).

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
  to the logs. To check the setup without inviting anyone, the Global Admin can use **Settings >
  Global > Email > Send test email**, which sends a short message to their own address and reports the outcome.

#### OAuth sign-in (Microsoft 365 and Google Workspace)

Microsoft 365 and Google Workspace are retiring password sign-in for SMTP. Set `SMTP_AUTH=oauth2`
to sign in with OAuth 2.0 (SMTP XOAUTH2) instead; everything else about mail stays the same.
`SMTP_USER` is the mailbox the app sends as, `SMTP_PASSWORD` must be unset, and
`SMTP_OAUTH_CLIENT_ID`, `SMTP_OAUTH_CLIENT_SECRET`, `SMTP_OAUTH_TOKEN_URL` and `SMTP_OAUTH_SCOPE`
are required — a missing or contradictory setting stops the app at startup, naming the variable.
The optional `SMTP_OAUTH_REFRESH_TOKEN` picks the grant: unset, the app uses the
**client-credentials** grant (app-only, the Microsoft 365 route); set, the **refresh-token**
grant (Gmail, and delegated Microsoft 365). Access tokens are fetched on the first send, cached
in memory and renewed a minute before they expire; the app never contacts the provider at
startup, and tokens and secrets are never logged. A token that cannot be fetched fails the send
like any other mail failure: the invitation or reset is kept and the admin gets the link to copy.

**Microsoft 365 (app-only, client credentials):**

1. **Create the sending mailbox.** A shared mailbox works well: it needs no licence, and its
   sign-in can stay blocked because the app never signs in as it. In the Exchange admin center,
   go to *Recipients > Mailboxes > Add a shared mailbox* (e.g. `powerscape@example.com`).
2. **Register an app in Entra** (*App registrations > New registration*: single tenant, no
   redirect URI). Note the **Application (client) ID** and the **Directory (tenant) ID**.
3. **Add the permission.** Under *API permissions > Add a permission*, open the **APIs my
   organization uses** tab and search for *Office 365 Exchange Online* (or its app ID
   `00000002-0000-0ff1-ce00-000000000000`). Choose **Application permissions** and tick
   **`SMTP.SendAsApp`** under SMTP, then **Grant admin consent**. It is not listed under
   Microsoft Graph. The delegated `SMTP.Send` and Graph's `Mail.Send` are the wrong permissions
   for this setup.
4. **Create a client secret** (*Certificates & secrets*). Copy its **Value**, not the Secret ID,
   and note when it expires: sending stops when it does.
5. **Copy the enterprise app's Object ID** from *Enterprise applications* (search the app's
   name). It differs from the Object ID on the App registration page, and using that one is the
   most common mistake.
6. **Give the app access to the mailbox** in Exchange Online PowerShell. The app needs both
   **FullAccess** and **SendAs**: with SendAs alone, sign-in succeeds but every send fails with
   `430 4.2.0 STOREDRV; mailbox logon failure`.

   ```powershell
   Connect-ExchangeOnline -UserPrincipalName admin@example.com
   New-ServicePrincipal -AppId <client-id> -ObjectId <enterprise-app-object-id> -DisplayName "Powerscape Mail"
   Add-MailboxPermission -Identity powerscape@example.com -User <enterprise-app-object-id> -AccessRights FullAccess -AutoMapping $false
   Add-RecipientPermission -Identity powerscape@example.com -Trustee <enterprise-app-object-id> -AccessRights SendAs -Confirm:$false
   Set-CASMailbox -Identity powerscape@example.com -SmtpClientAuthenticationDisabled $false
   ```

   The last line allows SMTP AUTH on the mailbox, which many tenants turn off. Permission
   changes can take 15 to 60 minutes to reach the mailbox, so wait before testing.

7. Configure the app (tenant-specific token URL, application scope). `SMTP_USER` is the
   mailbox's primary address, and `SMTP_PASSWORD` and `SMTP_OAUTH_REFRESH_TOKEN` stay unset:

   ```bash
   SMTP_HOST=smtp.office365.com SMTP_PORT=587 SMTP_AUTH=oauth2 \
   SMTP_USER=powerscape@example.com MAIL_FROM="Powerscape <powerscape@example.com>" \
   SMTP_OAUTH_CLIENT_ID=<client-id> SMTP_OAUTH_CLIENT_SECRET=<secret> \
   SMTP_OAUTH_TOKEN_URL=https://login.microsoftonline.com/<tenant-id>/oauth2/v2.0/token \
   SMTP_OAUTH_SCOPE=https://outlook.office365.com/.default docker compose up -d
   ```

8. Check it with **Settings > Global > Email > Send test email**. Common errors:
   - **Token error, e.g. `AADSTS7000215`**: the secret is wrong (often the Secret ID was pasted
     instead of the Value) or has expired.
   - **`535 5.7.3 Authentication unsuccessful`**: SMTP AUTH is off for the mailbox or the
     tenant, the service principal was registered with the App registration's Object ID instead
     of the enterprise app's, or the app also has an Exchange RBAC role assignment that conflicts
     with the mailbox permissions (use only the mailbox permissions above).
   - **`430 4.2.0 STOREDRV; mailbox logon failure`**: the app lacks FullAccess on the mailbox,
     or a fresh permission hasn't reached the mailbox yet. Grant it and wait up to an hour.

**Google Workspace / Gmail (refresh token):**

1. In Google Cloud Console create an OAuth client (type *Web application*), enable the **Gmail
   API**, and add `https://developers.google.com/oauthplayground` as a redirect URI.
2. In the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground), use your own
   client ID/secret (gear icon), authorize the scope `https://mail.google.com/` as the sending
   mailbox, and exchange the code for tokens. Copy the **refresh token**. (A Google Workspace
   admin may need to allow the app's access first.)
3. Configure the app:

   ```bash
   SMTP_HOST=smtp.gmail.com SMTP_PORT=587 SMTP_AUTH=oauth2 \
   SMTP_USER=powerscape@example.com MAIL_FROM="Powerscape <powerscape@example.com>" \
   SMTP_OAUTH_CLIENT_ID=<client-id> SMTP_OAUTH_CLIENT_SECRET=<secret> \
   SMTP_OAUTH_TOKEN_URL=https://oauth2.googleapis.com/token \
   SMTP_OAUTH_SCOPE=https://mail.google.com/ \
   SMTP_OAUTH_REFRESH_TOKEN=<refresh-token> docker compose up -d
   ```

   Google rotates refresh tokens occasionally; the app keeps the newest one for as long as it
   runs. If sends start failing with an `invalid_grant` token error after a restart, mint a
   fresh refresh token and update the variable.

With either provider, check the setup with **Settings > Global > Email > Send test email** before
inviting anyone.

## License

Powerscape is free software: you can redistribute it and/or modify it under the terms of the
GNU General Public License as published by the Free Software Foundation, either version 3 of
the License, or (at your option) any later version. It is distributed in the hope that it will
be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or
FITNESS FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE) for the full text.
