import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { workspaceCalendar } from "@powerscape/shared";
import { connect, type Sql } from "../src/db/postgres.js";
import type { UserRow } from "../src/services/authService.js";
import { moveProject, previewProjectMove, undoBatch } from "../src/services/moveService.js";
import { movePhase, previewPhaseShift } from "../src/services/phaseDependencyService.js";
import { freshDatabase, testDatabase } from "./db.js";

/**
 * Regression guard for the cost of auto-shift (see docs/performance-audit.md): a move sends the
 * same number of statements however many projects, phases and reminders it carries along, so a
 * long chain is not a long series of round trips. The benchmark in scripts/bench-auto-shift.ts
 * measures the times.
 */

let db: Sql;
let counting: Sql;
let queries = 0;
let user: UserRow;

afterAll(async () => {
  await counting?.end();
});

beforeEach(async () => {
  db = await freshDatabase();
  if (!counting) {
    // One connection, so no new one (and its type lookup) joins the count halfway.
    counting = connect((await testDatabase()).url, { max: 1, onQuery: () => queries++ });
    // A new connection first looks up the server's array types: keep that out of the counts.
    await counting`SELECT ${[1]}::int[]`;
  }
  [user] = await db<UserRow[]>`INSERT INTO users (email, display_name, system_role) VALUES ('owner@example.com', 'Owner', 'member') RETURNING *`;
});

async function count<T>(fn: (sql: Sql) => Promise<T>): Promise<{ result: T; queries: number }> {
  const before = queries;
  const result = await fn(counting);
  return { result, queries: queries - before };
}

/**
 * `length` projects of 10 working days, back to back and chained finish -> start, in a new
 * workspace. Each has two dated phases chained, an unscheduled one and three open tasks with
 * reminders (each with a sub-task). Returns the head.
 */
async function chain(name: string, length: number, workingWeekends: boolean): Promise<number> {
  const cal = workspaceCalendar(workingWeekends);
  const [ws] = await db<{ id: number }[]>`INSERT INTO workspaces (name, working_weekends) VALUES (${name}, ${workingWeekends}) RETURNING id`;
  await db`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${ws!.id}, ${user.id}, 'member')`;
  let start = "2030-01-07";
  let previous: number | null = null;
  let head = 0;
  for (let i = 0; i < length; i++) {
    const end = cal.addWorkingDays(start, 9);
    const [p] = await db<{ id: number }[]>`
      INSERT INTO projects (owner_id, name, status, start_date, predicted_end_date, workspace_id)
      VALUES (${user.id}, ${`${name} ${i}`}, 'active', ${start}, ${end}, ${ws!.id}) RETURNING id`;
    const id = p!.id;
    if (i === 0) head = id;
    await db`INSERT INTO project_members (project_id, user_id, role) VALUES (${id}, ${user.id}, 'admin')`;
    if (previous !== null) await db`INSERT INTO dependencies (source_project_id, target_project_id) VALUES (${previous}, ${id})`;
    const mid = cal.addWorkingDays(start, 4);
    const phases = await db<{ id: number }[]>`
      INSERT INTO project_phases (project_id, name, order_index, start_date, end_date) VALUES
        (${id}, 'One', 0, ${start}, ${mid}), (${id}, 'Two', 1, ${cal.addWorkingDays(mid, 1)}, ${end}), (${id}, 'Later', 2, NULL, NULL)
      RETURNING id`;
    await db`INSERT INTO phase_dependencies (source_phase_id, target_phase_id) VALUES (${phases[0]!.id}, ${phases[1]!.id})`;
    for (let t = 0; t < 3; t++) {
      const [task] = await db<{ id: number }[]>`
        INSERT INTO tasks (project_id, phase_id, order_index, owner_id, title, reminder_at)
        VALUES (${id}, ${phases[t]!.id}, ${t}, ${user.id}, 'Task', ${`${start}T09:00`}) RETURNING id`;
      await db`INSERT INTO tasks (project_id, phase_id, parent_id, owner_id, title) VALUES (${id}, ${phases[t]!.id}, ${task!.id}, ${user.id}, 'Sub')`;
    }
    previous = id;
    start = cal.addWorkingDays(end, 1);
  }
  return head;
}

/** A project with `length` phases of 3 working days, chained, each with two tasks with reminders. Returns its first phase. */
async function phaseChain(name: string, length: number): Promise<number> {
  const cal = workspaceCalendar(false);
  const [ws] = await db<{ id: number }[]>`INSERT INTO workspaces (name) VALUES (${name}) RETURNING id`;
  await db`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${ws!.id}, ${user.id}, 'member')`;
  const [p] = await db<{ id: number }[]>`
    INSERT INTO projects (owner_id, name, status, start_date, predicted_end_date, workspace_id)
    VALUES (${user.id}, ${name}, 'active', '2030-01-07', '2031-12-31', ${ws!.id}) RETURNING id`;
  await db`INSERT INTO project_members (project_id, user_id, role) VALUES (${p!.id}, ${user.id}, 'admin')`;
  let start = "2030-01-07";
  let previous: number | null = null;
  let first = 0;
  for (let i = 0; i < length; i++) {
    const end = cal.addWorkingDays(start, 2);
    const [phase] = await db<{ id: number }[]>`
      INSERT INTO project_phases (project_id, name, order_index, start_date, end_date) VALUES (${p!.id}, ${`P${i}`}, ${i}, ${start}, ${end}) RETURNING id`;
    if (i === 0) first = phase!.id;
    if (previous !== null) await db`INSERT INTO phase_dependencies (source_phase_id, target_phase_id) VALUES (${previous}, ${phase!.id})`;
    for (let t = 0; t < 2; t++) {
      await db`
        INSERT INTO tasks (project_id, phase_id, order_index, owner_id, title, reminder_at)
        VALUES (${p!.id}, ${phase!.id}, ${t}, ${user.id}, 'Task', ${`${start}T10:00`})`;
    }
    previous = phase!.id;
    start = cal.addWorkingDays(end, 1);
  }
  return first;
}

/** The head's dates, 5 working days later. */
async function later(head: number, workingWeekends: boolean) {
  const cal = workspaceCalendar(workingWeekends);
  const [p] = await db<{ start_date: string; predicted_end_date: string }[]>`SELECT start_date, predicted_end_date FROM projects WHERE id = ${head}`;
  return { startDate: cal.addWorkingDays(p!.start_date, 5), predictedEndDate: cal.addWorkingDays(p!.predicted_end_date, 5) };
}

describe("auto-shift cost", () => {
  it("a project move sends as many statements for a chain of 25 as for one of 5, and undoes in one step", async () => {
    const short = await chain("Short", 5, false);
    const long = await chain("Long", 25, true);

    const previewShort = await count(async (sql) => previewProjectMove(sql, user, short, await later(short, false)));
    const previewLong = await count(async (sql) => previewProjectMove(sql, user, long, await later(long, true)));
    expect(previewShort.queries).toBe(previewLong.queries);
    // The preview counts what the apply carries: dated phases only, not unscheduled ones.
    expect(previewLong.result).toMatchObject({ shiftedPhases: 50, shiftedTasks: 75 });

    const applyShort = await count(async (sql) => moveProject(sql, user, short, await later(short, false)));
    const applyLong = await count(async (sql) => moveProject(sql, user, long, await later(long, true)));
    expect(applyLong.result.changes).toHaveLength(25);
    expect(applyLong.result).toMatchObject({ shiftedPhases: 50, shiftedTasks: 75 });
    expect(applyShort.queries).toBe(applyLong.queries);
    // Generous: a handful of statements per move, nothing per row.
    expect(applyLong.queries).toBeLessThan(60);

    await undoBatch(db, user, applyLong.result.batchId!);
    const phases = await db<{ start_date: string | null }[]>`
      SELECT ph.start_date FROM project_phases ph JOIN projects p ON p.id = ph.project_id
      WHERE p.id = ${long} AND ph.name = 'One'`;
    expect(phases[0]!.start_date).toBe("2030-01-07");
    const reminders = await db<{ reminder_at: string }[]>`
      SELECT reminder_at FROM tasks WHERE project_id = ${long} AND reminder_at IS NOT NULL`;
    expect(reminders.every((r) => r.reminder_at === "2030-01-07T09:00")).toBe(true);
  });

  it("a phase move sends as many statements for 25 shifted phases as for 5", async () => {
    const short = await phaseChain("Short", 5);
    const long = await phaseChain("Long", 25);
    const input = (phase: number) =>
      db<{ start_date: string; end_date: string }[]>`SELECT start_date, end_date FROM project_phases WHERE id = ${phase}`.then(([p]) => ({
        startDate: workspaceCalendar(false).addWorkingDays(p!.start_date, 3),
        endDate: workspaceCalendar(false).addWorkingDays(p!.end_date, 3),
      }));

    const previewShort = await count(async (sql) => previewPhaseShift(sql, user, short, await input(short)));
    const previewLong = await count(async (sql) => previewPhaseShift(sql, user, long, await input(long)));
    expect(previewLong.result.phaseChanges).toHaveLength(25);
    expect(previewShort.queries).toBe(previewLong.queries);

    const applyShort = await count(async (sql) => movePhase(sql, user, short, await input(short)));
    const applyLong = await count(async (sql) => movePhase(sql, user, long, await input(long)));
    expect(applyLong.result.phaseChanges).toHaveLength(25);
    expect(applyLong.result.reminderChanges).toHaveLength(50);
    expect(applyShort.queries).toBe(applyLong.queries);
  });
});
