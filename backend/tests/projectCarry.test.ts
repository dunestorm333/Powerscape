import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MoveResultDTO, PhaseDTO, PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, setup, type TestContext } from "./helpers.js";
import { createSession } from "../src/services/authService.js";
import type { TaskResultDTO } from "../src/services/taskService.js";

// 2030-01-07 is a Monday. Project A runs 2030-01-07 .. 2030-03-29 (a Friday).
let ctx: TestContext;
let adminId: number;

const req = (method: "GET" | "POST", url: string, payload?: unknown) =>
  as(ctx, ctx.admin, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
const setNow = (iso: string) => {
  vi.setSystemTime(new Date(iso));
  ctx.admin = `ps_session=${createSession(ctx.db, adminId)}`;
};

async function mkTask(pid: number, phaseId: number, extra: Record<string, unknown> = {}): Promise<TaskDTO> {
  const res = await req("POST", `/api/projects/${pid}/tasks`, {
    phaseId,
    title: "T",
    startDate: "2030-01-08",
    dueDate: "2030-01-11",
    quadrant: "do",
    ...extra,
  });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as TaskResultDTO).task;
}
async function mkPhase(pid: number, name: string, startDate: string): Promise<number> {
  const res = await req("POST", `/api/projects/${pid}/phases`, { name });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as PhaseDTO).id;
}
const phases = async (pid: number) => ((await req("GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).phases;
const tasks = async (pid: number) => (await req("GET", `/api/projects/${pid}/tasks`)).json() as TaskDTO[];
const taskRows = () => ctx.db.prepare("SELECT * FROM tasks ORDER BY id").all();
const phaseRows = () => ctx.db.prepare("SELECT * FROM project_phases ORDER BY id").all();
const move = (pid: number, startDate: string, predictedEndDate: string, preview = false) =>
  req("POST", `/api/projects/${pid}/move${preview ? "/preview" : ""}`, { startDate, predictedEndDate });
const generalOf = async (pid: number) => (await phases(pid))[0]!.id;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-01-07T09:00:00.000Z"));
  ctx = await setup();
  adminId = ctx.db.prepare("SELECT id FROM users WHERE email = 'admin@example.com'").pluck().get() as number;
});
afterEach(async () => {
  vi.useRealTimers();
  await ctx.app.close();
});

describe("project moves carry phases and tasks", () => {
  it("shifts phase starts and task dates by the same working days, across weekends", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    const general = await generalOf(a);
    const build = await mkPhase(a, "Build", "2030-01-14");
    const t1 = await mkTask(a, general); // Tue 8 .. Fri 11
    const t2 = await mkTask(a, build, { startDate: "2030-01-14", dueDate: "2030-01-18" });

    // One working day later: Friday's due date lands on Monday.
    const res = await move(a, "2030-01-08", "2030-04-01");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ shiftedPhases: 2, shiftedTasks: 2 });

    const byId = new Map((await tasks(a)).map((t) => [t.id, t]));
    expect(byId.get(t1.id)).toMatchObject({ startDate: "2030-01-09", dueDate: "2030-01-14" });
    expect(byId.get(t2.id)).toMatchObject({ startDate: "2030-01-15", dueDate: "2030-01-21" });
    const ps = new Map((await phases(a)).map((p) => [p.id, p]));
    expect(ps.get(general)).toMatchObject({ startDate: "2030-01-09", endDate: "2030-01-14" });
    expect(ps.get(build)).toMatchObject({ startDate: "2030-01-15", endDate: "2030-01-21" });
  });

  it("resizing a project (start unchanged) moves nothing", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    const t = await mkTask(a, await generalOf(a));
    const res = await move(a, "2030-01-07", "2030-04-05");
    expect(res.json()).toMatchObject({ shiftedPhases: 0, shiftedTasks: 0 });
    expect((await tasks(a))[0]).toMatchObject({ id: t.id, startDate: "2030-01-08", dueDate: "2030-01-11" });
  });

  it("skips done tasks, which keep their dates and SLA result", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    const general = await generalOf(a);
    const open = await mkTask(a, general);
    const done = await mkTask(a, general, { status: "done" });
    const before = ctx.db.prepare("SELECT * FROM tasks WHERE id = ?").get(done.id);

    const preview = (await move(a, "2030-01-14", "2030-04-05", true)).json() as MoveResultDTO;
    expect(preview).toMatchObject({ shiftedPhases: 1, shiftedTasks: 1 });
    await move(a, "2030-01-14", "2030-04-05");

    expect(ctx.db.prepare("SELECT * FROM tasks WHERE id = ?").get(done.id)).toEqual(before);
    const moved = (await tasks(a)).find((t) => t.id === open.id)!;
    expect(moved).toMatchObject({ startDate: "2030-01-15", dueDate: "2030-01-18" });
  });

  it("preview reports the counts and writes nothing", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    await mkPhase(a, "Build", "2030-01-14");
    await mkTask(a, await generalOf(a));
    const tBefore = taskRows();
    const pBefore = phaseRows();
    const preview = (await move(a, "2030-01-14", "2030-04-05", true)).json() as MoveResultDTO;
    expect(preview).toMatchObject({ shiftedPhases: 2, shiftedTasks: 1 });
    expect(taskRows()).toEqual(tBefore);
    expect(phaseRows()).toEqual(pBefore);
  });

  it("carries the tasks of dependents shifted by an auto-shift", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    const b = await createProject(ctx, ctx.admin, "B", "2030-04-01", "2030-04-05");
    const tb = await mkTask(b, await generalOf(b), { startDate: "2030-04-02", dueDate: "2030-04-04" });
    expect((await req("POST", `/api/projects/${b}/dependencies`, { predecessorId: a })).statusCode).toBe(201);

    // A ends Fri 5 Apr after the move, so B must start Mon 8 Apr: one working day later.
    const preview = (await move(a, "2030-01-14", "2030-04-05", true)).json() as MoveResultDTO;
    expect(preview.changes.map((c) => c.projectId)).toEqual([a, b]);
    expect(preview).toMatchObject({ shiftedPhases: 2, shiftedTasks: 1 });

    await move(a, "2030-01-14", "2030-04-05");
    expect((await tasks(b))[0]).toMatchObject({ id: tb.id, startDate: "2030-04-09", dueDate: "2030-04-11" });
    expect((await phases(b))[0]).toMatchObject({ startDate: "2030-04-09", endDate: "2030-04-11" });
  });

  it("a new dependency's auto-shift carries the successor's tasks too", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-01-11");
    const b = await createProject(ctx, ctx.admin, "B", "2030-01-09", "2030-01-15");
    const tb = await mkTask(b, await generalOf(b), { startDate: "2030-01-10", dueDate: "2030-01-11" });
    const res = await req("POST", `/api/projects/${b}/dependencies`, { predecessorId: a });
    expect(res.json()).toMatchObject({ shiftedPhases: 1, shiftedTasks: 1 });
    // B moves from Wed 9 to Mon 14: three working days.
    expect((await tasks(b))[0]).toMatchObject({ id: tb.id, startDate: "2030-01-15", dueDate: "2030-01-16" });
  });

  it("is one audit batch that a single undo reverses", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    const b = await createProject(ctx, ctx.admin, "B", "2030-04-01", "2030-04-05");
    await mkTask(a, await generalOf(a));
    await mkTask(a, await mkPhase(a, "Build", "2030-01-14"), { startDate: "2030-01-14", dueDate: "2030-01-18" });
    await mkTask(b, await generalOf(b), { startDate: "2030-04-02", dueDate: "2030-04-04" });
    await req("POST", `/api/projects/${b}/dependencies`, { predecessorId: a });
    const projectsBefore = ctx.db.prepare("SELECT * FROM projects ORDER BY id").all();
    const tBefore = taskRows();
    const pBefore = phaseRows();

    const moved = (await move(a, "2030-01-14", "2030-04-05")).json() as MoveResultDTO;
    expect(taskRows()).not.toEqual(tBefore);
    const kinds = ctx.db
      .prepare("SELECT entity_type, COUNT(*) AS n FROM audit_log WHERE batch_id = ? GROUP BY entity_type ORDER BY entity_type")
      .all(moved.batchId);
    expect(kinds).toEqual([
      { entity_type: "phase", n: 3 },
      { entity_type: "project", n: 2 },
      { entity_type: "task", n: 3 },
    ]);

    const undo = await req("POST", `/api/audit/batches/${moved.batchId}/undo`);
    expect(undo.statusCode).toBe(200);
    const strip = (rows: unknown[]) => rows.map((r) => ({ ...(r as object), updated_at: 0 }));
    expect(strip(taskRows())).toEqual(strip(tBefore));
    expect(strip(phaseRows())).toEqual(strip(pBefore));
    expect(strip(ctx.db.prepare("SELECT * FROM projects ORDER BY id").all())).toEqual(strip(projectsBefore));
  });
});

describe("SLA dates follow a project move", () => {
  it("shift by the same working days and the status is recomputed", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    // Do = 1 working day: the clock starts 2030-01-07 and is due Tue 2030-01-08.
    const t = await mkTask(a, await generalOf(a));
    expect(t.slaDueDate).toBe("2030-01-08");

    setNow("2030-01-09T09:00:00.000Z");
    expect((await tasks(a))[0]!.slaStatus).toBe("breached");
    ctx.db.prepare("UPDATE tasks SET sla_breached_at = ?, sla_at_risk_at = ? WHERE id = ?").run("2030-01-09T08:00:00.000Z", "2030-01-08T08:00:00.000Z", t.id);

    await move(a, "2030-01-08", "2030-04-01"); // one working day later
    const moved = (await tasks(a))[0]!;
    expect(moved.slaStartedAt).toBe("2030-01-08T09:00:00.000Z");
    expect(moved.slaDueDate).toBe("2030-01-09");
    expect(moved.slaStatus).toBe("at_risk"); // due today, no longer breached
    const m = ctx.db.prepare("SELECT sla_at_risk_at, sla_breached_at FROM tasks WHERE id = ?").get(t.id);
    expect(m).toEqual({ sla_at_risk_at: "2030-01-08T08:00:00.000Z", sla_breached_at: null });

    await move(a, "2030-01-14", "2030-04-05"); // further out: the clock has not started yet
    const later = (await tasks(a))[0]!;
    expect(later.slaDueDate).toBe("2030-01-15");
    expect(later.slaStatus).toBe("not_started");
    expect(ctx.db.prepare("SELECT sla_at_risk_at FROM tasks WHERE id = ?").pluck().get(t.id)).toBeNull();
  });

  it("keeps the window length across a weekend", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    const t = await mkTask(a, await generalOf(a), { quadrant: "delegate" }); // 3 working days: Mon 7 -> Thu 10
    expect(t.slaDueDate).toBe("2030-01-10");
    await move(a, "2030-01-10", "2030-04-03"); // +3 working days
    expect((await tasks(a))[0]).toMatchObject({ slaStartedAt: "2030-01-10T09:00:00.000Z", slaDueDate: "2030-01-15" });
  });

  it("met and missed SLAs stay fixed; a clock that has not started stays unstarted", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    const general = await generalOf(a);
    const met = await mkTask(a, general, { status: "done" });
    const missed = await mkTask(a, general, { status: "done" });
    ctx.db.prepare("UPDATE tasks SET sla_met = 0 WHERE id = ?").run(missed.id);
    const before = ctx.db.prepare("SELECT sla_started_at, sla_due_date, sla_days, sla_met FROM tasks WHERE id IN (?, ?) ORDER BY id").all(met.id, missed.id);

    // A second phase that waits on General keeps its tasks' clocks unstarted.
    const later = await mkPhase(a, "Later", "2030-02-04");
    await mkTask(a, general); // open task so "Later" stays blocked
    await req("POST", `/api/phases/${later}/dependencies`, { predecessorId: general });
    const waiting = await mkTask(a, later, { startDate: "2030-02-05", dueDate: "2030-02-07" });
    expect(waiting.slaStartedAt).toBeNull();

    await move(a, "2030-01-14", "2030-04-05");
    expect(ctx.db.prepare("SELECT sla_started_at, sla_due_date, sla_days, sla_met FROM tasks WHERE id IN (?, ?) ORDER BY id").all(met.id, missed.id)).toEqual(before);
    const w = (await tasks(a)).find((t) => t.id === waiting.id)!;
    expect(w).toMatchObject({ startDate: "2030-02-12", dueDate: "2030-02-14", slaStartedAt: null, slaDueDate: null });
  });
});
