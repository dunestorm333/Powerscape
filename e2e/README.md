# End-to-end tests

Playwright drives Chromium against the **production Docker image** (the root `Dockerfile`) running
with Postgres, the way a deployment runs it. The suite covers sign-in and invitations, switching
workspaces, creating and moving projects and phases on the roadmap, tasks and sub-tasks on the
phase canvas, the Backlog, My board and the Unscheduled board, dragging tag and member chips onto
tasks, comments and mentions, a second tab receiving live updates, archiving a phase and restoring
it from Archived, renaming a task in place from its right-click menu, and jumping to a task by
typing `#<id>` in search.

## Running

```sh
npm ci
npx playwright install chromium   # once per machine (CI adds --with-deps)

npm run e2e                       # build + start the stack, run the suite, tear it down
npm run e2e -- specs/canvas.spec.ts --headed   # arguments go to `playwright test`
```

`npm run e2e` (`node e2e/stack.mjs test`):

1. `docker compose -p ps-e2e -f docker-compose.prod.yml -f e2e/docker-compose.e2e.yml up -d --build --wait`,
   after a `down -v`, so the database is always empty;
2. `playwright test -c e2e`;
3. prints the app's last log lines if a test failed, then `down -v` (set `E2E_KEEP=1` to keep the
   stack running).

The stack runs under its own Compose project (`ps-e2e`) with the app on `127.0.0.1:28080` and no
published Postgres port, so a dev stack on 8080/5173/5432 is never touched.
`e2e/docker-compose.e2e.yml` is an override of `docker-compose.prod.yml`: it replaces the port,
sets `PUBLIC_URL` to match, sets `INITIAL_ADMIN_EMAIL=admin@e2e.test`, and turns restarts off.
`POSTGRES_PASSWORD` and `SESSION_SECRET` get throwaway values.

### Against a stack that is already running

```sh
npm run e2e:up                    # start it (fresh database) and leave it running
npm run e2e:run                   # run the suite against it, as often as you like
npm run e2e:run -- --ui           # Playwright's UI mode
npm run e2e:down                  # stop it and delete its volumes
```

`npm run e2e:run` is plain `playwright test -c e2e`; it tests whatever `E2E_BASE_URL` points at
(default `http://localhost:28080`). Every test makes its own uniquely named projects, tags and
users, so reruns against the same database pass, and the files run side by side.

| Variable | Default | Use |
| --- | --- | --- |
| `E2E_BASE_URL` | `http://localhost:${E2E_PORT}` | The app under test |
| `E2E_PORT` | `28080` | Host port of the e2e stack |
| `E2E_COMPOSE_PROJECT` | `ps-e2e` | Compose project whose logs hold the bootstrap link |
| `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` | `admin@e2e.test` / `e2e-Admin-password-1` | The first admin |
| `E2E_ADMIN_INVITE_URL` | (from the logs) | The bootstrap link, for a stack not run by Compose |
| `E2E_WORKERS` | `4` | Parallel workers |
| `E2E_KEEP` | unset | `1` keeps the stack after `npm run e2e` |

## How the first admin is made

Powerscape is invite-only. On an empty database with `INITIAL_ADMIN_EMAIL` set, the server logs
a one-time sign-up link for that address:

```
No users yet. Create the first admin account for admin@e2e.test at: http://localhost:28080/invite/<token>
```

The `setup` Playwright project (`setup/auth.setup.ts`) runs before every spec, in order:

1. **The first admin signs up**: it reads that line from `docker compose -p ps-e2e logs app` (or
   takes `E2E_ADMIN_INVITE_URL`), opens the link and fills in the sign-up form. If the admin already
   exists (a rerun against a running stack) it signs in through the form instead. The session is
   saved to `e2e/.auth/admin.json`, the default `storageState` of every spec.
2. **A second workspace** is created from Settings. The server moves its creator into it, so the
   step switches the admin back to Default through the workspace menu: the current workspace is
   kept per user on the server, and every spec works in Default as the admin.
3. **A member is invited**: the admin invites `bea.…@e2e.test` from Settings → Invite people. The
   image sends no mail (no `SMTP_HOST`/`MAIL_FROM`), so the page shows the invitation link to copy;
   the step opens it in a fresh browser context, signs up, and checks the link can't be used twice.
   Her session goes to `e2e/.auth/member.json` and her id, name and email, with the second
   workspace's name, to `e2e/.auth/run-info.json`. Specs get her through the `member` fixture
   (`support/fixtures.ts`): a second, signed-in browser context.

`e2e/.auth/` holds session cookies for a throwaway stack and is git-ignored.

## Layout

```
e2e/
  playwright.config.ts       projects: setup -> chromium (admin storage state)
  docker-compose.e2e.yml     override of docker-compose.prod.yml
  stack.mjs                  up / down / logs / test
  setup/auth.setup.ts        first admin, second workspace, invited member
  specs/
    auth.spec.ts             sign-in redirect, wrong password, sign in and out
    workspaces.spec.ts       an invitation into two workspaces (with a project grant), switching
    roadmap.spec.ts          new project + dragging its bar; phases: add, reorder, schedule, see on
                             the roadmap; archive a phase and restore it from Archived
    canvas.spec.ts           tasks and sub-tasks; rename in place; tag and member chips dragged onto
                             cards; #<id> jump from search
    boards.spec.ts           Backlog -> My board -> Unscheduled -> a project phase -> Backlog
    comments.spec.ts         @mention -> live notification -> reply shows up live
    live.spec.ts             two tabs: task, status, rename, phase and project changes arrive live
  support/                   env, fixtures, locators and API seeding helpers
```

Specs that test something other than creating data seed it through the REST API with the page's own
session (`seedProject` in `support/app.ts`); what a spec is about is always done through the UI.

### Notes on the trickier interactions

- **Chips and cards** are native HTML5 draggables (`draggable` + `dataTransfer`, no dnd-kit), so
  `locator.dragTo()` works: Chromium turns its mouse moves into `dragstart`/`dragover`/`drop`.
- **Roadmap bars** move with pointer events while the roadmap is unlocked: the test clicks
  *Locked*, then drags with `page.mouse` in small steps.
- **Phase bars** on the roadmap are thin SVG targets; the test focuses one and presses Enter.
- **The Unscheduled board's card menu** lists every project's unscheduled phase as a "To …" item,
  so its last items can sit below the fold; the test moves a card from there by dragging it onto
  the dock's *Roadmap* target instead.
- **Live updates** come over the `/api/notifications/stream` server-sent events. The second-tab test
  never reloads or focuses the watching tab, so a refetch on window focus can't make it pass.

## Debugging

- `npx playwright show-report e2e/playwright-report` opens the last HTML report.
- A failing test keeps a trace, screenshot and video under `e2e/test-results/`;
  `npx playwright show-trace e2e/test-results/<test>/trace.zip` replays it step by step, and the
  test's `error-context.md` has the page's accessibility tree at the failure.
- `npm run e2e:up`, then `npm run e2e:run -- --headed --workers 1 specs/canvas.spec.ts`, or
  `--debug` to step through with the inspector, or `--ui`.
- `node e2e/stack.mjs logs` prints the app's logs. The app is also usable by hand at
  http://localhost:28080 (admin@e2e.test / `e2e-Admin-password-1`).
- In CI the `e2e` job uploads `e2e/playwright-report` and `e2e/test-results` as the
  `playwright-report` artifact when it fails.
