/**
 * Auto-shift benchmark: times a move at the head of long dependency chains, through the same
 * service calls the API makes (so inside the same SERIALIZABLE transactions), and counts the SQL
 * statements each one sends.
 *
 *   npm run bench:auto-shift -w @powerscape/backend                       # PGlite, 100/250/500 projects
 *   npm run bench:auto-shift -w @powerscape/backend -- --sizes=100 --runs=5
 *   BENCH_DATABASE_URL=postgres://user:pw@localhost:15432/postgres npm run bench:auto-shift -w @powerscape/backend
 *
 * With BENCH_DATABASE_URL (a server and a user that may CREATE DATABASE), each size runs in a new
 * database that is dropped afterwards; without it, an in-process PGlite. It never touches an
 * existing database's data.
 *
 * Per size N, two workspaces are built, one Monday to Friday and one with working weekends, each
 * with N roadmap projects:
 * - a spine: 80% of the projects in one finish-to-start chain, packed back to back (so a move of
 *   the head pushes every one of them), with a lag of 1 on every 7th link;
 * - fan-out: the other 20% hang off spine projects (each spine project k with k % 4 === 1 gets
 *   one), FS from their parent plus an SS link from the parent's predecessor, so the topological
 *   pass sees several incoming links;
 * - every project: 4 dated phases chained finish -> start and 2 unscheduled ones, 12 tasks (8 open
 *   with a reminder, 2 done with a reminder, 2 open without) each with a sub-task, and one
 *   subscriber who is told about delays;
 * - one large "canvas" project (not in the chain): 30 phases (25 dated, chained; 5 unscheduled)
 *   and 600 tasks (200 with reminders, each with 2 sub-tasks).
 *
 * Operations (each run `--runs` times; the applies commit, so each pushes the chain further):
 * - project preview: POST /api/projects/:id/move/preview of the spine head, 5 working days later
 * - project apply:   POST /api/projects/:id/move, the same move
 * - phase preview:   POST /api/phases/:id/move/preview of the canvas's first phase, 3 working days later
 * - phase apply:     POST /api/phases/:id/move, the same move
 * - concurrent:      the two workspaces' head moves applied at the same time (serialization retries)
 */
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import { workspaceCalendar, type WorkingCalendar } from "@powerscape/shared";
import { connect, migrate, type Sql } from "../src/db/postgres.js";
import type { UserRow } from "../src/services/authService.js";
import { moveProject, previewProjectMove } from "../src/services/moveService.js";
import { movePhase, previewPhaseShift } from "../src/services/phaseDependencyService.js";

const args = new Map(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, v] = a.slice(2).split("=");
      return [k!, v ?? "true"] as const;
    }),
);
const sizes = (args.get("sizes") ?? "100,250,500").split(",").map(Number);
const runs = Number(args.get("runs") ?? 3);
const serverUrl = process.env.BENCH_DATABASE_URL;

// ---- Database ----

interface BenchDatabase {
  url: string;
  max: number;
  label: string;
  close: () => Promise<void>;
}

async function openDatabase(): Promise<BenchDatabase> {
  if (serverUrl) {
    const name = `powerscape_bench_${randomBytes(4).toString("hex")}`;
    const admin = connect(serverUrl, { max: 1 });
    await admin.unsafe(`CREATE DATABASE ${name}`);
    const url = new URL(serverUrl);
    url.pathname = `/${name}`;
    const [{ server_version: version }] = (await admin`SHOW server_version`) as unknown as [{ server_version: string }];
    return {
      url: url.toString(),
      max: 10,
      label: `Postgres ${version ?? ""}`.trim(),
      close: async () => {
        await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
        await admin.end();
      },
    };
  }
  const pg = await PGlite.create({ extensions: { citext } });
  const server = new PGLiteSocketServer({ db: pg, port: 0, host: "127.0.0.1", maxConnections: 4 });
  await server.start();
  return {
    url: `postgres://postgres@${server.getServerConn()}/postgres`,
    max: 1,
    label: "PGlite (in-process)",
    close: async () => {
      await server.stop();
      await pg.close();
    },
  };
}

// ---- Data ----

const BASE = "2030-01-07"; // a Monday
const PROJECT_DAYS = 9; // working days after the start: 10-day projects
const PHASES_DATED = 4;
const PHASES_UNSCHEDULED = 2;
const TASKS = 12;

interface Built {
  head: number;
  projects: number;
  canvasPhase: number;
  canvasTasks: number;
}

async function insertMany<T extends Record<string, unknown>>(sql: Sql, table: string, rows: T[], returning = false): Promise<{ id: number }[]> {
  const out: { id: number }[] = [];
  // Keep each statement under the 65535-parameter limit.
  const cols = rows.length > 0 ? Object.keys(rows[0]!).length : 1;
  const chunk = Math.max(1, Math.floor(60_000 / cols));
  for (let i = 0; i < rows.length; i += chunk) {
    // The rows are plain column -> value objects; postgres.js turns them into a multi-row VALUES list.
    const part = rows.slice(i, i + chunk) as never;
    if (returning) out.push(...(await sql<{ id: number }[]>`INSERT INTO ${sql(table)} ${sql(part)} RETURNING id`));
    else await sql`INSERT INTO ${sql(table)} ${sql(part)}`;
  }
  return out;
}

/** N chained projects (and the canvas project) in a new workspace; returns what the moves need. */
async function buildWorkspace(sql: Sql, name: string, workingWeekends: boolean, n: number, owner: number, watcher: number): Promise<Built> {
  const cal: WorkingCalendar = workspaceCalendar(workingWeekends);
  const [ws] = await sql<{ id: number }[]>`INSERT INTO workspaces (name, working_weekends) VALUES (${name}, ${workingWeekends}) RETURNING id`;
  const workspaceId = ws!.id;
  await sql`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${workspaceId}, ${owner}, 'member'), (${workspaceId}, ${watcher}, 'member')`;

  // Project layout: spine first, then leaves hanging off spine projects.
  const spineCount = Math.ceil(n * 0.8);
  type Spec = { start: string; end: string; parent: number | null; grand: number | null; lag: number };
  const specs: Spec[] = [];
  let start = BASE;
  for (let i = 0; i < spineCount; i++) {
    const lag = i > 0 && i % 7 === 0 ? 1 : 0;
    if (i > 0) start = cal.addWorkingDays(specs[i - 1]!.end, 1 + lag);
    specs.push({ start, end: cal.addWorkingDays(start, PROJECT_DAYS), parent: i > 0 ? i - 1 : null, grand: null, lag });
  }
  for (let k = 0; specs.length < n; k = (k + 4) % spineCount) {
    const parent = k + 1 < spineCount ? k + 1 : 0;
    const s = cal.addWorkingDays(specs[parent]!.end, 1);
    specs.push({ start: s, end: cal.addWorkingDays(s, PROJECT_DAYS), parent, grand: parent > 0 ? parent - 1 : null, lag: 0 });
  }

  const projectIds = (
    await insertMany(
      sql,
      "projects",
      specs.map((s, i) => ({
        owner_id: owner,
        name: `${name} project ${i + 1}`,
        status: "active",
        start_date: s.start,
        predicted_end_date: s.end,
        workspace_id: workspaceId,
      })),
      true,
    )
  ).map((r) => r.id);

  await insertMany(sql, "project_members", projectIds.map((id) => ({ project_id: id, user_id: owner, role: "admin" })));
  await insertMany(sql, "subscribers", projectIds.map((id) => ({ project_id: id, user_id: watcher, subscriber_role: "notify" })));
  const deps: Record<string, unknown>[] = [];
  specs.forEach((s, i) => {
    if (s.parent !== null) deps.push({ source_project_id: projectIds[s.parent], target_project_id: projectIds[i], dependency_type: "FS", lag_days: s.lag });
    if (s.grand !== null && i >= spineCount) {
      deps.push({ source_project_id: projectIds[s.grand], target_project_id: projectIds[i], dependency_type: "SS", lag_days: 2 });
    }
  });
  await insertMany(sql, "dependencies", deps);

  // Phases: 4 dated, back to back inside the project and chained; 2 unscheduled.
  const phaseRows: Record<string, unknown>[] = [];
  specs.forEach((s, i) => {
    let ps = s.start;
    for (let p = 0; p < PHASES_DATED; p++) {
      const pe = p === PHASES_DATED - 1 ? s.end : cal.addWorkingDays(ps, 1);
      phaseRows.push({ project_id: projectIds[i], name: `Phase ${p + 1}`, order_index: p, start_date: ps, end_date: pe });
      ps = cal.addWorkingDays(pe, 1);
    }
    for (let p = 0; p < PHASES_UNSCHEDULED; p++) {
      phaseRows.push({ project_id: projectIds[i], name: `Later ${p + 1}`, order_index: PHASES_DATED + p, start_date: null, end_date: null });
    }
  });
  const phaseIds = (await insertMany(sql, "project_phases", phaseRows, true)).map((r) => r.id);
  const perProject = PHASES_DATED + PHASES_UNSCHEDULED;
  const phaseDeps: Record<string, unknown>[] = [];
  for (let i = 0; i < specs.length; i++) {
    for (let p = 1; p < PHASES_DATED; p++) {
      phaseDeps.push({ source_phase_id: phaseIds[i * perProject + p - 1], target_phase_id: phaseIds[i * perProject + p] });
    }
  }
  await insertMany(sql, "phase_dependencies", phaseDeps);

  // Tasks: 8 open with a reminder, 2 done with a reminder, 2 open without; each with a sub-task.
  const taskRows: Record<string, unknown>[] = [];
  specs.forEach((s, i) => {
    for (let t = 0; t < TASKS; t++) {
      const phaseIndex = t % perProject;
      const dated = phaseIndex < PHASES_DATED;
      const done = t === 8 || t === 9;
      const hasReminder = t < 10;
      taskRows.push({
        project_id: projectIds[i],
        phase_id: phaseIds[i * perProject + phaseIndex],
        order_index: t,
        owner_id: owner,
        title: `Task ${t + 1}`,
        status: done ? "done" : t % 3 === 0 ? "in_progress" : "todo",
        reminder_at: hasReminder ? `${dated ? phaseRows[i * perProject + phaseIndex]!.start_date : s.start} 09:30` : null,
        completed_at: done ? new Date().toISOString() : null,
      });
    }
  });
  const taskIds = (await insertMany(sql, "tasks", taskRows, true)).map((r) => r.id);
  await insertMany(
    sql,
    "tasks",
    taskRows.map((t, i) => ({ ...t, parent_id: taskIds[i], title: `${t.title as string} / sub`, reminder_at: null })),
  );

  // The canvas: one big project outside the chain.
  const canvasStart = BASE;
  const canvasEnd = cal.addWorkingDays(canvasStart, 25 * 3 + 20);
  const [canvas] = await sql<{ id: number }[]>`
    INSERT INTO projects (owner_id, name, status, start_date, predicted_end_date, workspace_id)
    VALUES (${owner}, ${`${name} canvas`}, 'active', ${canvasStart}, ${canvasEnd}, ${workspaceId}) RETURNING id`;
  const canvasId = canvas!.id;
  await sql`INSERT INTO project_members (project_id, user_id, role) VALUES (${canvasId}, ${owner}, 'admin')`;
  const canvasPhases: Record<string, unknown>[] = [];
  let cs = canvasStart;
  for (let p = 0; p < 30; p++) {
    if (p < 25) {
      const ce = cal.addWorkingDays(cs, 2);
      canvasPhases.push({ project_id: canvasId, name: `Stage ${p + 1}`, order_index: p, start_date: cs, end_date: ce });
      cs = cal.addWorkingDays(ce, 1);
    } else {
      canvasPhases.push({ project_id: canvasId, name: `Idea ${p - 24}`, order_index: p, start_date: null, end_date: null });
    }
  }
  const canvasPhaseIds = (await insertMany(sql, "project_phases", canvasPhases, true)).map((r) => r.id);
  await insertMany(
    sql,
    "phase_dependencies",
    canvasPhaseIds.slice(1, 25).map((id, p) => ({ source_phase_id: canvasPhaseIds[p], target_phase_id: id })),
  );
  const canvasTaskRows = Array.from({ length: 200 }, (_, t) => {
    const p = t % 30;
    return {
      project_id: canvasId,
      phase_id: canvasPhaseIds[p],
      order_index: t,
      owner_id: owner,
      title: `Canvas task ${t + 1}`,
      status: t % 10 === 9 ? "done" : "todo",
      reminder_at: p < 25 ? `${canvasPhases[p]!.start_date as string} 10:00` : null,
    };
  });
  const canvasTaskIds = (await insertMany(sql, "tasks", canvasTaskRows, true)).map((r) => r.id);
  await insertMany(
    sql,
    "tasks",
    canvasTaskRows.flatMap((t, i) => [0, 1].map((k) => ({ ...t, parent_id: canvasTaskIds[i], order_index: k, title: `${t.title} / ${k}`, reminder_at: null }))),
  );

  return { head: projectIds[0]!, projects: projectIds.length, canvasPhase: canvasPhaseIds[0]!, canvasTasks: canvasTaskRows.length * 3 };
}

// ---- Measuring ----

let queries = 0;
let begins = 0;
/** With --profile, the statements of each operation's first run, grouped (the N+1 hunt). */
const profile = args.has("profile");
let statements: Map<string, number> | null = null;

interface Sample {
  ms: number;
  queries: number;
  begins: number;
}

async function measure(fn: () => Promise<unknown>): Promise<Sample> {
  const q0 = queries;
  const b0 = begins;
  const t0 = performance.now();
  await fn();
  return { ms: performance.now() - t0, queries: queries - q0, begins: begins - b0 };
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

interface Row {
  size: number;
  calendar: string;
  op: string;
  ms: number;
  queries: number;
  shifted: string;
}
const results: Row[] = [];

async function bench(size: number): Promise<void> {
  const db = await openDatabase();
  let sql = connect(db.url, { max: db.max });
  await migrate(sql);
  await sql.end();
  sql = connect(db.url, {
    max: db.max,
    onQuery: (q) => {
      queries++;
      if (/^\s*begin/i.test(q)) begins++;
      if (statements) {
        const key = q.replace(/\s+/g, " ").trim().slice(0, 110);
        statements.set(key, (statements.get(key) ?? 0) + 1);
      }
    },
  });
  try {
    const [owner] = await sql<UserRow[]>`
      INSERT INTO users (email, display_name, system_role) VALUES ('owner@bench.test', 'Owner', 'member') RETURNING *`;
    const [watcher] = await sql<{ id: number }[]>`
      INSERT INTO users (email, display_name, system_role) VALUES ('watcher@bench.test', 'Watcher', 'member') RETURNING id`;
    const t0 = performance.now();
    const weekdays = await buildWorkspace(sql, "Weekdays", false, size, owner!.id, watcher!.id);
    const weekends = await buildWorkspace(sql, "Weekends", true, size, owner!.id, watcher!.id);
    await sql`ANALYZE`;
    const user = (await sql<UserRow[]>`SELECT * FROM users WHERE id = ${owner!.id}`)[0]!;
    const counts = (await sql<{ p: number; ph: number; t: number; d: number }[]>`
      SELECT (SELECT COUNT(*) FROM projects) AS p, (SELECT COUNT(*) FROM project_phases) AS ph,
             (SELECT COUNT(*) FROM tasks) AS t, (SELECT COUNT(*) FROM dependencies) AS d`)[0]!;
    console.error(
      `\n[${db.label}] size ${size}: ${counts.p} projects, ${counts.d} project links, ${counts.ph} phases, ${counts.t} tasks (seeded in ${Math.round(performance.now() - t0)} ms)`,
    );

    for (const [label, built, weekendsOn] of [
      ["Mon-Fri", weekdays, false],
      ["7-day", weekends, true],
    ] as const) {
      const cal = workspaceCalendar(weekendsOn);
      const projectMove = async () => {
        const [p] = await sql<{ start_date: string; predicted_end_date: string }[]>`
          SELECT start_date, predicted_end_date FROM projects WHERE id = ${built.head}`;
        return { startDate: cal.addWorkingDays(p!.start_date, 5), predictedEndDate: cal.addWorkingDays(p!.predicted_end_date, 5) };
      };
      const phaseMove = async () => {
        const [p] = await sql<{ start_date: string; end_date: string }[]>`
          SELECT start_date, end_date FROM project_phases WHERE id = ${built.canvasPhase}`;
        return { startDate: cal.addWorkingDays(p!.start_date, 3), endDate: cal.addWorkingDays(p!.end_date, 3) };
      };

      const ops: [string, () => Promise<string>][] = [
        [
          "project preview",
          async () => {
            const r = await previewProjectMove(sql, user, built.head, await projectMove());
            return `${r.changes.length} projects, ${r.shiftedPhases} phases, ${r.shiftedTasks} reminders`;
          },
        ],
        [
          "project apply",
          async () => {
            const r = await moveProject(sql, user, built.head, await projectMove());
            return `${r.changes.length} projects, ${r.shiftedPhases} phases, ${r.shiftedTasks} reminders`;
          },
        ],
        [
          "phase preview",
          async () => {
            const r = await previewPhaseShift(sql, user, built.canvasPhase, await phaseMove());
            return `${r.phaseChanges.length} phases, ${r.reminderChanges.length} reminders`;
          },
        ],
        [
          "phase apply",
          async () => {
            const r = await movePhase(sql, user, built.canvasPhase, await phaseMove());
            return `${r.phaseChanges.length} phases, ${r.reminderChanges.length} reminders`;
          },
        ],
      ];
      for (const [op, fn] of ops) {
        const samples: Sample[] = [];
        let shifted = "";
        for (let r = 0; r < runs; r++) {
          let out = "";
          if (profile && r === 0) statements = new Map();
          const s = await measure(async () => {
            out = await fn();
          });
          if (statements) {
            const top = [...statements].sort((a, b) => b[1] - a[1]).slice(0, Number(args.get("top") ?? 12));
            console.error(`    ${op}: top statements`);
            for (const [q, c] of top) console.error(`      ${String(c).padStart(6)}  ${q}`);
            statements = null;
          }
          // The input lookups above add 1 query each; leave them out of the count.
          samples.push({ ...s, queries: s.queries - 1 });
          shifted = out;
        }
        const row = { size, calendar: label, op, ms: median(samples.map((s) => s.ms)), queries: median(samples.map((s) => s.queries)), shifted };
        results.push(row);
        console.error(`  ${label.padEnd(8)} ${op.padEnd(16)} ${row.ms.toFixed(0).padStart(7)} ms ${String(row.queries).padStart(7)} queries   ${shifted}`);
      }
    }

    // Both workspaces' heads moved at once: two SERIALIZABLE transactions that each read the
    // whole schedule. Retries show up as extra BEGINs.
    if (db.max > 1) {
      const both = await measure(async () => {
        await Promise.all(
          [
            [weekdays, false],
            [weekends, true],
          ].map(async ([built, on]) => {
            const b = built as Built;
            const cal = workspaceCalendar(on as boolean);
            const [p] = await sql<{ start_date: string; predicted_end_date: string }[]>`
              SELECT start_date, predicted_end_date FROM projects WHERE id = ${b.head}`;
            await moveProject(sql, user, b.head, {
              startDate: cal.addWorkingDays(p!.start_date, 5),
              predictedEndDate: cal.addWorkingDays(p!.predicted_end_date, 5),
            });
          }),
        );
      });
      const retries = both.begins - 2;
      results.push({ size, calendar: "both", op: "concurrent apply", ms: both.ms, queries: both.queries - 2, shifted: `${retries} retries` });
      console.error(`  both     concurrent apply ${both.ms.toFixed(0).padStart(7)} ms ${String(both.queries - 2).padStart(7)} queries   ${retries} retries`);
    }
  } finally {
    await sql.end();
    await db.close();
  }
}

for (const size of sizes) await bench(size);

console.log("\n| Projects per workspace | Calendar | Operation | Median ms | Queries | Shifted |");
console.log("|---:|---|---|---:|---:|---|");
for (const r of results) console.log(`| ${r.size} | ${r.calendar} | ${r.op} | ${r.ms.toFixed(0)} | ${r.queries} | ${r.shifted} |`);
