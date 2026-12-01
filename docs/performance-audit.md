# Performance audit (0.14.5.0)

Two questions: how auto-shift copes with a large, chained roadmap, and how the roadmap and a big
phase canvas load in the browser. Measured on `feature/0.14.5.0` (with phase archiving) before and
after the fixes below.

## Machine and setup

- Apple M4 Max (16 cores, 48 GB), macOS 27.2, Node 26.5, Docker 29.8.
- Postgres 18.6 (`postgres:18-alpine`) in Docker on the same machine, reached over the published
  port; PGlite (Postgres in WebAssembly, in-process) as the second database.
- The app as shipped: the production image (`Dockerfile`), run with its own Compose project.
- Lighthouse 12.6.0, desktop preset, headless Chrome for Testing, signed in by passing the session
  cookie in `--extra-headers`. Median of 3 runs.

Numbers are from a fast local machine with no network latency, so they flatter absolute times;
the before/after ratios and statement counts are what carry over to a real deployment, where every
statement also pays a network round trip.

## 1. Auto-shift

### What a move does

A project move (`POST /api/projects/:id/move`, `moveService.moveProject`) runs in one SERIALIZABLE
transaction (`db/postgres.ts`, `transaction()`), retried from the start on a serialization failure.
That transaction is the server's "move lock": two moves that touch the same rows behave as if they
ran one after the other. (The roadmap's padlock, `uiStore.moveLocked`, is a client-side switch that
only stops bars from being dragged; it does not reach the server.)

Inside it: the whole project graph is loaded, `previewMove`/`autoShift` (packages/shared
`scheduler.ts`, working-day maths from `calendar.ts`, the workspace's working-weekends calendar)
computes every pushed project, then each changed project's dates are written, its dated phases and
its open tasks' reminders are carried by the same number of working days (`projectCarry.ts`;
unscheduled phases have no dates and are skipped), everything is audited under one batch (so one
undo reverts it), and subscribers of delayed projects are notified. A phase move
(`phaseDependencyService.movePhase`) does the same within one project's phase chain. Previews
(`/move/preview`) run the same code read-only (projects) or rolled back (phases).

### Dataset (`backend/scripts/bench-auto-shift.ts`)

Per size N, two workspaces, one Monday to Friday and one with working weekends, each with N projects:

- a spine of 80% of the projects in one finish-to-start chain, packed back to back so a move of the
  head pushes every project, with a 1-day lag on every 7th link;
- fan-out: the other 20% hang off spine projects (FS from the parent plus an SS link from the
  parent's predecessor);
- per project: 4 dated phases chained, 2 unscheduled phases, 12 tasks (8 open with reminders, 2 done
  with reminders, 2 without) each with a sub-task, one subscriber;
- a "canvas" project outside the chain: 30 phases (25 dated and chained, 5 unscheduled), 600 tasks.

At N = 500: 1,002 projects, 1,198 project links, 6,060 phases, 25,200 tasks.

Operations: move the spine head 5 working days later (preview, then apply), move the canvas's first
phase 3 working days later (preview, then apply), and both workspaces' head moves applied at once.

### Results, real Postgres (median of 3, ms / SQL statements)

| Projects | Calendar | Operation | Before ms | After ms | Before statements | After statements |
|---:|---|---|---:|---:|---:|---:|
| 100 | Mon-Fri | project preview | 40 | 15 | 212 | 14 |
| 100 | Mon-Fri | project apply (100 projects, 400 phases, 800 reminders) | 1,843 | 132 | 7,406 | 425 |
| 100 | Mon-Fri | phase preview (25 phases, 156 reminders) | 279 | 23 | 1,125 | 48 |
| 100 | Mon-Fri | phase apply | 488 | 21 | 1,124 | 47 |
| 100 | 7-day | project apply | 1,593 | 109 | 7,406 | 425 |
| 250 | Mon-Fri | project preview | 94 | 15 | 512 | 14 |
| 250 | Mon-Fri | project apply (250 projects, 1,000 phases, 2,000 reminders) | 2,544 | 283 | 18,506 | 1,026 |
| 250 | 7-day | project apply | 2,866 | 245 | 18,506 | 1,026 |
| 500 | Mon-Fri | project preview | 154 | 27 | 1,012 | 14 |
| 500 | Mon-Fri | project apply (500 projects, 2,000 phases, 4,000 reminders) | 4,857 | 524 | 37,006 | 2,027 |
| 500 | 7-day | project preview | 136 | 16 | 1,012 | 14 |
| 500 | 7-day | project apply | 5,014 | 497 | 37,006 | 2,027 |
| 500 | Mon-Fri | phase preview | 147 | 20 | 1,125 | 48 |
| 500 | Mon-Fri | phase apply | 152 | 20 | 1,124 | 47 |
| 500 | both | concurrent apply (1 retry) | 11,432 | 1,172 | 110,326 | 5,655 |

PGlite shows the same shape (500 projects, Mon-Fri apply: 3,243 ms -> 485 ms; phase apply
105 ms -> 19 ms). The working-day maths itself is not a cost: the 7-day and Mon-Fri runs take the
same time, and `autoShift` on 1,000 projects is a few milliseconds of the totals above.

### What was slow

Profiling the statements of one apply (`--profile`) showed it was all round trips, row by row:

| Statement (500-project apply, before) | Count |
|---|---:|
| `SELECT pg_notify(...)` (one live-update announcement per audit row) | ~7,000 |
| `SELECT workspace_id, personal_owner_id FROM projects` (audience of each audit row) | ~6,500 |
| `INSERT INTO audit_log` | ~6,500 |
| `SELECT ... FROM audit_log WHERE batch_id AND entity` (coalescing check per row) | ~6,000 |
| `UPDATE tasks SET <every column>` / `UPDATE project_phases SET <every column>` | 4,000 / 2,000 |
| per project: calendar, phases, tasks, name, subscribers lookups | 6 x 500 |

A preview also counted each project's phases and tasks one project at a time, and a phase move
read each shifted phase and task with its own `SELECT` before writing it.

### Fixes (behaviour unchanged)

- `auditService.writeAudits`: records a list of changes exactly as `writeAudit` one after the other
  would (same rows, same order, same coalescing into earlier rows of the batch), with one audience
  query, one `pg_notify` per distinct announcement (inside a transaction Postgres delivers identical
  notifications once anyway), one coalescing query and multi-row `INSERT`s. An entity listed twice
  falls back to the row-by-row path.
- `carryProjectContents`, `applyPhaseShift`, `applyDateChanges`: read every row in one query and
  write with one `UPDATE ... FROM unnest(...)` per table (`writePhaseDates`, `writeTaskReminders`),
  writing only the columns a shift changes. A row listed twice falls back to the old path;
  `applyPhaseShift` still refuses an archived phase, as `getPhaseRow` does.
- `countCarried`, `notifyProjectsDelayed`, `projectCalendars`, `projectAudiences`: one query for all
  projects instead of one or two per project.
- Bug found on the way: the project-move preview counted unscheduled phases as "shifted" while the
  apply (rightly) leaves them alone, so the dialog's "Also shifts N phases" overstated. It now counts
  dated phases only (400 vs 600 above).

A move now costs a fixed ~14 statements plus ~4 per delayed project (the notification: recipients'
settings, the template, the insert, the announcement).

### Regression guard

`backend/tests/movePerformance.test.ts` counts the statements of a project move along chains of 5
and 25 projects (one with working weekends, all with unscheduled phases and reminders), and of a
phase move shifting 5 and 25 phases, and asserts the counts are equal (and under 60 for a project
move); it also undoes the long move and checks the dates and reminders come back. Counting uses the
new `onQuery` option of `connect()`.

### Still open

- Notifications of delayed projects are sent one project at a time (~4 statements each). Batching
  `notify()` across projects would make a move constant-cost; it touches the notification
  preferences and mail paths, so it is left as a follow-up.
- Concurrent moves in unrelated workspaces conflict: `loadSchedule` reads every project and
  dependency, so two SERIALIZABLE moves always overlap and one is retried (the "1 retry" rows). Now
  that a move is ~0.5 s rather than ~5 s, a retry is cheap. Loading only the moved project's
  workspace (links never cross workspaces) would avoid most retries but changes what a legacy
  cross-workspace link would do, so it is a recommendation rather than a fix.

## 2. Lighthouse

### Dataset (`backend/scripts/seed-large.ts`)

On top of a fresh install (first admin signed up through the bootstrap invitation): 150 projects in
10 chains of finish-to-start links, each with 4 dated chained phases, 1 unscheduled phase and 8
tasks with a sub-task (a third tagged), plus "Big canvas": 30 phases (25 dated and chained with some
fan-out, 5 unscheduled) and 600 tasks (200 tasks with 2 sub-tasks each, a third tagged, some with
Markdown descriptions). 151 projects, 780 phases, 3,000 tasks in all.

Pages: the roadmap (`/`) and the big canvas (`/projects/<id>`, which keeps the roadmap mounted
behind it).

### Results (median of 3 runs)

| Page | Build | Perf | A11y | BP | FCP s | LCP s | TBT ms | Speed index s | Transfer KiB | DOM elements |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| roadmap | before | 88 | 92 | 100 | 1.33 | 1.67 | 92 | 1.33 | 1,467 | 51,618 |
| roadmap | after | **99** | 92 | 100 | 0.54 | 0.81 | 75 | 0.57 | 372 | 51,618 |
| canvas | before | 72 | 89 | 100 | 1.37 | 1.96 | 332 | 1.39 | 1,792 | 85,676 |
| canvas | after | **84** | 89 | 100 | 0.57 | 0.94 | 338 | 1.00 | 381 | 85,676 |

API times were all under 50 ms (the largest, the canvas's `GET /api/projects/:id/phases`, is
324 KiB of JSON in 44 ms), so no index was missing for these pages.

### Main opportunities found

1. **No text compression** (est. 1.0 to 1.3 MiB, ~0.8 to 1.1 s): the single 1.26 MB script, the
   CSS and every JSON answer went out uncompressed.
2. **No caching of hashed assets**: everything was served `cache-control: public, max-age=0`.
3. **Unused JavaScript** (786 KiB uncompressed): one 1.26 MB chunk; the code is spread evenly
   (projects/canvas 228 KB, react-dom 203 KB, motion 144 KB, zod 85 KB, settings 50 KB).
4. **DOM size** (51,600 elements on the roadmap, 85,700 with the canvas open) and the
   main-thread time it costs (TBT ~330 ms on the canvas).
5. Accessibility findings (contrast, ARIA roles, label mismatch, target size), covered by the
   separate accessibility audit (`docs/accessibility-audit.md`).

### Fixes

- The frontend build writes `.br` (quality 11) and `.gz` copies of every text asset
  (`frontend/scripts/compress.mjs`, run after `vite build`: 1,329 KiB -> 314 KiB brotli), served by
  `@fastify/static` with `preCompressed`.
- `backend/src/compression.ts`: API answers of 1 KiB or more are compressed (brotli quality 4, or
  gzip) when the client accepts it; streams (live updates, files, images) and small answers pass
  through. The canvas's phases answer drops from 324 KiB to ~7 KiB. No new dependency (node:zlib).
- `assets/*` (named by content hash) are sent `public, max-age=31536000, immutable`; `index.html`
  and other files `no-cache`, so a deploy is picked up on the next load and repeat visits fetch
  nothing else.

Tests: `backend/tests/compression.test.ts`.

### Recommendations (not done: larger or riskier changes)

- **Roadmap DOM**: 27,800 `<rect>`s and 19,200 `<g>`s are the drawn chains. `DependencyChain`
  draws a link every 6 px (1 to 2 rects and a group each), so a link spanning ten rows is ~190
  elements; 140 links make ~27,000. Options: draw only the links of rows in or near the viewport,
  or draw a resting chain as a few `<path>`s (or a pattern stroke) and switch to individual links
  only while one animates. Either changes how chains are drawn, so it needs a design check.
- **Canvas DOM**: each task card is ~55 elements, a third of them Lucide icons (grip, more,
  status radios, link and unlink: 17,000 icon elements for 600 tasks). Virtualising the phase lanes,
  or rendering the hover-only controls (grip, actions, status picker) only on hover or focus, would
  cut the 34,000 elements of the open canvas severalfold.
- **Unmount the roadmap behind the canvas** (or stop it re-rendering) while a project is open:
  51,600 elements stay mounted and in style/layout.
- **Code splitting**: the Settings, Profile, Team and Archived pages (~70 KB) could load with
  `React.lazy`; worth ~20 KiB compressed, so low priority now that assets are compressed and cached.
  Splitting the canvas (~230 KB) from the roadmap would help the first load more, at the cost of a
  short wait the first time a project opens (prefetch on hover would hide it).
- Ship source maps (or `hidden` source maps) if production debugging matters; Lighthouse flags it.

## How to re-run

### Auto-shift benchmark

```sh
# PGlite, sizes 100, 250 and 500, 3 runs each
npm run bench:auto-shift -w @powerscape/backend
# a real Postgres: a user that may CREATE DATABASE (each size gets a new database, dropped after)
BENCH_DATABASE_URL=postgres://powerscape:powerscape@localhost:15432/postgres npm run bench:auto-shift -w @powerscape/backend
# options: --sizes=100,500 --runs=5 --profile (top statements per operation) --top=30
```

It prints progress to stderr and a Markdown table to stdout. The guard test runs with the suite:
`npx vitest run --root backend tests/movePerformance.test.ts`.

### Lighthouse

Use your own Compose project and ports so a running instance is never touched. With a standalone
Compose file (Postgres published on 15432, the app built from the repo on 18080, `INITIAL_ADMIN_EMAIL`
set):

```sh
docker compose -p ps-perf -f perf-compose.yml up -d --build --wait
docker logs ps-perf-app-1 | grep invite/          # the first admin's sign-up link
curl -si http://localhost:18080/api/auth/local/register -H 'content-type: application/json' \
  -H 'origin: http://localhost:18080' \
  --data '{"token":"<token>","displayName":"Perf","password":"<a password>"}' | grep set-cookie
npm run seed:large -w @powerscape/backend -- postgres://powerscape:powerscape@localhost:15432/powerscape --email=<admin email>
CHROME_PATH=<Chrome or Chrome for Testing binary> npx -y lighthouse@12.6.0 http://localhost:18080/ \
  --preset=desktop --only-categories=performance,accessibility,best-practices \
  --extra-headers='{"Cookie":"ps_session=<cookie value>"}' --chrome-flags=--headless=new \
  --output=json --output-path=roadmap.json
# the same for http://localhost:18080/projects/<Big canvas id>
docker compose -p ps-perf -f perf-compose.yml down -v
```
