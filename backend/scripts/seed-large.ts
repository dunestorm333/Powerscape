/**
 * Adds a large dataset to an existing Powerscape database, for performance work (Lighthouse on the
 * roadmap and a big phase canvas; see docs/performance-audit.md):
 * - `--projects` roadmap projects (default 150) in the user's current workspace, in chains of
 *   finish -> start dependencies (10 chains, so the roadmap draws many arrows), each with 4 dated
 *   phases chained inside the project, 1 unscheduled phase and 8 tasks with a sub-task each;
 * - one "Big canvas" project with 30 phases (25 dated and chained, 5 unscheduled) and
 *   `--canvas-tasks` tasks (default 200), each with 2 sub-tasks, a third of them tagged.
 *
 *   npm run seed:large -w @powerscape/backend -- postgres://user:pw@localhost:15432/powerscape --email=admin@example.com
 *
 * It writes straight to the tables (thousands of rows in a second) and records no audit history.
 * It only adds rows; run it against a throwaway database, never production.
 */
import { defaultCalendar as cal, todayISO } from "@powerscape/shared";
import { connect, single, type Sql } from "../src/db/postgres.js";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? fallback;
const url = args.find((a) => !a.startsWith("--")) ?? process.env.DATABASE_URL;
if (!url) {
  console.error("Pass a database URL (or set DATABASE_URL).");
  process.exit(1);
}
const projectCount = Number(flag("projects", "150"));
const canvasTasks = Number(flag("canvas-tasks", "200"));
const email = flag("email", "");

const sql: Sql = connect(url, { max: 1 });

async function insertMany(table: string, rows: Record<string, unknown>[], returning = false): Promise<number[]> {
  const ids: number[] = [];
  const cols = rows.length > 0 ? Object.keys(rows[0]!).length : 1;
  const chunk = Math.max(1, Math.floor(60_000 / cols));
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk) as never;
    if (returning) ids.push(...(await sql<{ id: number }[]>`INSERT INTO ${sql(table)} ${sql(part)} RETURNING id`).map((r) => r.id));
    else await sql`INSERT INTO ${sql(table)} ${sql(part)}`;
  }
  return ids;
}

const user = await single(
  email
    ? sql<{ id: number; current_workspace_id: number | null }[]>`SELECT id, current_workspace_id FROM users WHERE email = ${email}`
    : sql<{ id: number; current_workspace_id: number | null }[]>`SELECT id, current_workspace_id FROM users ORDER BY id LIMIT 1`,
);
if (!user?.current_workspace_id) {
  console.error("No user with a current workspace: sign up the first admin, then run this again.");
  process.exit(1);
}
const owner = user.id;
const workspaceId = user.current_workspace_id;

// Tags of the workspace, created once.
const TAGS = ["frontend", "backend", "design", "infra", "research", "bug", "customer", "docs"];
const COLORS = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#06b6d4", "#3b82f6", "#8b5cf6", "#ec4899"];
await sql`
  INSERT INTO tags (name, color, workspace_id, created_by)
  SELECT * FROM unnest(${TAGS}::text[], ${COLORS}::text[], ${TAGS.map(() => workspaceId)}::int[], ${TAGS.map(() => owner)}::int[])
  ON CONFLICT DO NOTHING`;
const tagIds = (await sql<{ id: number }[]>`SELECT id FROM tags WHERE workspace_id = ${workspaceId} ORDER BY id`).map((t) => t.id);

const STATUSES = ["todo", "todo", "in_progress", "review", "done"] as const;
const PRIORITIES = [null, "low", "medium", "high"] as const;
const start0 = cal.addWorkingDays(todayISO(), -40);

// ---- Roadmap projects, in 10 chains ----
const chains = 10;
type Spec = { start: string; end: string; previous: number | null };
const specs: Spec[] = [];
for (let i = 0; i < projectCount; i++) {
  const chainIndex = i % chains;
  const previous = i >= chains ? i - chains : null;
  const start = previous === null ? cal.addWorkingDays(start0, chainIndex * 3) : cal.addWorkingDays(specs[previous]!.end, 1);
  specs.push({ start, end: cal.addWorkingDays(start, 14 + (i % 5) * 3), previous });
}
const projectIds = await insertMany(
  "projects",
  specs.map((s, i) => ({
    owner_id: owner,
    name: `Project ${String(i + 1).padStart(3, "0")}`,
    description: "Generated for performance testing.",
    status: i % 9 === 0 ? "planning" : "active",
    start_date: s.start,
    predicted_end_date: s.end,
    workspace_id: workspaceId,
  })),
  true,
);
await insertMany("project_members", projectIds.map((id) => ({ project_id: id, user_id: owner, role: "admin" })));
await insertMany(
  "dependencies",
  specs.flatMap((s, i) => (s.previous === null ? [] : [{ source_project_id: projectIds[s.previous], target_project_id: projectIds[i] }])),
);

const phaseRows: Record<string, unknown>[] = [];
specs.forEach((s, i) => {
  let ps = s.start;
  for (let p = 0; p < 4; p++) {
    const pe = p === 3 ? s.end : cal.addWorkingDays(ps, 3);
    phaseRows.push({ project_id: projectIds[i], name: ["Discovery", "Design", "Build", "Launch"][p], order_index: p, start_date: ps, end_date: pe });
    ps = cal.addWorkingDays(pe, 1);
  }
  phaseRows.push({ project_id: projectIds[i], name: "Ideas", order_index: 4, start_date: null, end_date: null });
});
const phaseIds = await insertMany("project_phases", phaseRows, true);
await insertMany(
  "phase_dependencies",
  specs.flatMap((_, i) => [1, 2, 3].map((p) => ({ source_phase_id: phaseIds[i * 5 + p - 1], target_phase_id: phaseIds[i * 5 + p] }))),
);

async function addTasks(rows: Record<string, unknown>[], subtasks: number): Promise<number[]> {
  const ids = await insertMany("tasks", rows, true);
  await insertMany(
    "tasks",
    rows.flatMap((t, i) =>
      Array.from({ length: subtasks }, (_, k) => ({
        ...t,
        parent_id: ids[i],
        order_index: k,
        title: `${t.title as string}: step ${k + 1}`,
        status: k === 0 && t.status !== "todo" ? "done" : (t.status as string),
        reminder_at: null,
        priority: null,
      })),
    ),
  );
  const tagged = ids.filter((_, i) => i % 3 === 0);
  await insertMany(
    "task_tags",
    tagged.flatMap((id, i) => [{ task_id: id, tag_id: tagIds[i % tagIds.length] }, ...(i % 2 === 0 ? [{ task_id: id, tag_id: tagIds[(i + 3) % tagIds.length] }] : [])]),
  );
  return ids;
}

await addTasks(
  specs.flatMap((s, i) =>
    Array.from({ length: 8 }, (_, t) => {
      const phase = t % 5;
      const status = STATUSES[(i + t) % STATUSES.length]!;
      return {
        project_id: projectIds[i],
        phase_id: phaseIds[i * 5 + phase],
        order_index: t,
        owner_id: owner,
        title: `Task ${t + 1} of project ${i + 1}`,
        status,
        priority: PRIORITIES[t % PRIORITIES.length],
        reminder_at: phase < 4 && t % 2 === 0 ? `${phaseRows[i * 5 + phase]!.end_date as string}T09:00` : null,
        completed_at: status === "done" ? new Date().toISOString() : null,
      };
    }),
  ),
  1,
);

// ---- The big canvas ----
const canvasStart = cal.addWorkingDays(todayISO(), -20);
const canvasEnd = cal.addWorkingDays(canvasStart, 25 * 4 + 10);
const [canvasId] = await insertMany(
  "projects",
  [{ owner_id: owner, name: "Big canvas", description: "30 phases and many tasks.", status: "active", start_date: canvasStart, predicted_end_date: canvasEnd, workspace_id: workspaceId }],
  true,
);
await insertMany("project_members", [{ project_id: canvasId, user_id: owner, role: "admin" }]);
const canvasPhases: Record<string, unknown>[] = [];
let cs = canvasStart;
for (let p = 0; p < 30; p++) {
  if (p < 25) {
    const ce = cal.addWorkingDays(cs, 3);
    canvasPhases.push({ project_id: canvasId, name: `Stage ${p + 1}`, order_index: p, start_date: cs, end_date: ce });
    cs = cal.addWorkingDays(ce, 1);
  } else {
    canvasPhases.push({ project_id: canvasId, name: `Parking lot ${p - 24}`, order_index: p, start_date: null, end_date: null });
  }
}
const canvasPhaseIds = await insertMany("project_phases", canvasPhases, true);
// Mostly a straight chain, with some fan-out: every 5th stage also feeds the one 2 further on.
await insertMany("phase_dependencies", [
  ...canvasPhaseIds.slice(1, 25).map((id, p) => ({ source_phase_id: canvasPhaseIds[p], target_phase_id: id })),
  ...canvasPhaseIds.slice(0, 23).flatMap((id, p) => (p % 5 === 0 ? [{ source_phase_id: id, target_phase_id: canvasPhaseIds[p + 2] }] : [])),
]);
await addTasks(
  Array.from({ length: canvasTasks }, (_, t) => {
    const p = t % 30;
    const status = p < 3 ? "done" : p < 6 ? STATUSES[t % STATUSES.length]! : "todo";
    return {
      project_id: canvasId,
      phase_id: canvasPhaseIds[p],
      order_index: Math.floor(t / 30),
      owner_id: owner,
      title: `Canvas task ${t + 1}`,
      description: t % 4 === 0 ? "Some **Markdown** notes:\n\n- one\n- two" : "",
      status,
      priority: PRIORITIES[t % PRIORITIES.length],
      reminder_at: p < 25 && t % 3 === 0 ? `${canvasPhases[p]!.end_date as string}T10:00` : null,
      completed_at: status === "done" ? new Date().toISOString() : null,
    };
  }),
  2,
);

const counts = await single(sql<{ p: number; ph: number; t: number }[]>`
  SELECT (SELECT COUNT(*) FROM projects) AS p, (SELECT COUNT(*) FROM project_phases) AS ph, (SELECT COUNT(*) FROM tasks) AS t`);
console.log(`Added ${projectCount} chained projects and "Big canvas" (project ${canvasId}). The database now has ${counts.p} projects, ${counts.ph} phases, ${counts.t} tasks.`);
await sql.end();
