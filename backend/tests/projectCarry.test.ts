import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MoveResultDTO, PhaseDTO, PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, setup, value, type TestContext } from "./helpers.js";
import { createSession } from "../src/services/authService.js";
import type { TaskResultDTO } from "../src/services/taskService.js";

// 2030-01-07 is a Monday. Project A runs 2030-01-07 .. 2030-03-29 (a Friday).
let ctx: TestContext;
let adminId: number;

const req = (method: "GET" | "POST", url: string, payload?: unknown) =>
  as(ctx, ctx.admin, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
const setNow = async (iso: string) => {
  vi.setSystemTime(new Date(iso));
  ctx.admin = `ps_session=${await createSession(ctx.db, adminId)}`;
};

async function mkTask(pid: number, phaseId: number, extra: Record<string, unknown> = {}): Promise<TaskDTO> {
  const res = await req("POST", `/api/projects/${pid}/tasks`, {
    phaseId,
    title: "T",
    reminderAt: "2030-01-11T16:30", // Fri 11
    ...extra,
  });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as TaskResultDTO).task;
}
async function mkPhase(pid: number, name: string, startDate: string, endDate: string): Promise<number> {
  const res = await req("POST", `/api/projects/${pid}/phases`, { name, startDate, endDate });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as PhaseDTO).id;
}
const phases = async (pid: number) => ((await req("GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).phases;
const tasks = async (pid: number) => (await req("GET", `/api/projects/${pid}/tasks`)).json() as TaskDTO[];
const taskRows = () => ctx.db`SELECT * FROM tasks ORDER BY id`.then((rows) => [...rows]);
const phaseRows = () => ctx.db`SELECT * FROM project_phases ORDER BY id`.then((rows) => [...rows]);
const move = (pid: number, startDate: string, predictedEndDate: string, preview = false) =>
  req("POST", `/api/projects/${pid}/move${preview ? "/preview" : ""}`, { startDate, predictedEndDate });
const generalOf = async (pid: number) => (await phases(pid))[0]!.id;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-01-07T09:00:00.000Z"));
  ctx = await setup();
  adminId = await value(ctx.db.unsafe("SELECT id FROM users WHERE email = 'admin@example.com'")) as number;
});
afterEach(async () => {
  vi.useRealTimers();
  await ctx.app.close();
});

describe("project moves carry phases and reminders", () => {
  it("shifts phase dates and task reminders by the same working days, across weekends, keeping the time", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    const general = await generalOf(a);
    const build = await mkPhase(a, "Build", "2030-04-01", "2030-04-12");
    const t1 = await mkTask(a, general); // reminder Fri 11, 16:30
    const t2 = await mkTask(a, build, { reminderAt: "2030-04-05T09:00" });
    const t3 = await mkTask(a, build, { reminderAt: null });

    // One working day later: Friday's reminder lands on Monday.
    const res = await move(a, "2030-01-08", "2030-04-01");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ shiftedPhases: 2, shiftedTasks: 2 });

    const byId = new Map((await tasks(a)).map((t) => [t.id, t]));
    expect(byId.get(t1.id)).toMatchObject({ reminderAt: "2030-01-14T16:30" });
    expect(byId.get(t2.id)).toMatchObject({ reminderAt: "2030-04-08T09:00" });
    expect(byId.get(t3.id)).toMatchObject({ reminderAt: null });
    const ps = new Map((await phases(a)).map((p) => [p.id, p]));
    expect(ps.get(general)).toMatchObject({ startDate: "2030-01-08", endDate: "2030-04-01" });
    expect(ps.get(build)).toMatchObject({ startDate: "2030-04-02", endDate: "2030-04-15" });
  });

  it("resizing a project (start unchanged) moves nothing", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    const t = await mkTask(a, await generalOf(a));
    const res = await move(a, "2030-01-07", "2030-04-05");
    expect(res.json()).toMatchObject({ shiftedPhases: 0, shiftedTasks: 0 });
    expect((await tasks(a))[0]).toMatchObject({ id: t.id, reminderAt: "2030-01-11T16:30" });
    expect((await phases(a))[0]).toMatchObject({ startDate: "2030-01-07", endDate: "2030-03-29" });
  });

  it("skips done tasks, which keep their reminders", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    const general = await generalOf(a);
    const open = await mkTask(a, general);
    const done = await mkTask(a, general, { status: "done" });
    const before = (await ctx.db.unsafe("SELECT * FROM tasks WHERE id = $1", [done.id]))[0];

    const preview = (await move(a, "2030-01-14", "2030-04-05", true)).json() as MoveResultDTO;
    expect(preview).toMatchObject({ shiftedPhases: 1, shiftedTasks: 1 });
    await move(a, "2030-01-14", "2030-04-05");

    expect((await ctx.db.unsafe("SELECT * FROM tasks WHERE id = $1", [done.id]))[0]).toEqual(before);
    const moved = (await tasks(a)).find((t) => t.id === open.id)!;
    expect(moved).toMatchObject({ reminderAt: "2030-01-18T16:30" });
  });

  it("preview reports the counts and writes nothing", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    await mkPhase(a, "Build", "2030-04-01", "2030-04-12");
    await mkTask(a, await generalOf(a));
    const tBefore = await taskRows();
    const pBefore = await phaseRows();
    const preview = (await move(a, "2030-01-14", "2030-04-05", true)).json() as MoveResultDTO;
    expect(preview).toMatchObject({ shiftedPhases: 2, shiftedTasks: 1 });
    expect(await taskRows()).toEqual(tBefore);
    expect(await phaseRows()).toEqual(pBefore);
  });

  it("carries the phases and reminders of dependents shifted by an auto-shift", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    const b = await createProject(ctx, ctx.admin, "B", "2030-04-01", "2030-04-05");
    const tb = await mkTask(b, await generalOf(b), { reminderAt: "2030-04-04T11:00" });
    expect((await req("POST", `/api/projects/${b}/dependencies`, { predecessorId: a })).statusCode).toBe(201);

    // A ends Fri 5 Apr after the move, so B must start Mon 8 Apr: five working days later.
    const preview = (await move(a, "2030-01-14", "2030-04-05", true)).json() as MoveResultDTO;
    expect(preview.changes.map((c) => c.projectId)).toEqual([a, b]);
    expect(preview).toMatchObject({ shiftedPhases: 2, shiftedTasks: 1 });

    await move(a, "2030-01-14", "2030-04-05");
    expect((await tasks(b))[0]).toMatchObject({ id: tb.id, reminderAt: "2030-04-11T11:00" });
    expect((await phases(b))[0]).toMatchObject({ startDate: "2030-04-08", endDate: "2030-04-12" });
  });

  it("a new dependency's auto-shift carries the successor's reminders too", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-01-11");
    const b = await createProject(ctx, ctx.admin, "B", "2030-01-09", "2030-01-15");
    const tb = await mkTask(b, await generalOf(b), { reminderAt: "2030-01-11T08:15" });
    const res = await req("POST", `/api/projects/${b}/dependencies`, { predecessorId: a });
    expect(res.json()).toMatchObject({ shiftedPhases: 1, shiftedTasks: 1 });
    // B moves from Wed 9 to Mon 14: three working days.
    expect((await tasks(b))[0]).toMatchObject({ id: tb.id, reminderAt: "2030-01-16T08:15" });
  });

  it("is one audit batch that a single undo reverses", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2030-01-07", "2030-03-29");
    const b = await createProject(ctx, ctx.admin, "B", "2030-04-01", "2030-04-05");
    await mkTask(a, await generalOf(a));
    await mkTask(a, await mkPhase(a, "Build", "2030-04-01", "2030-04-12"), { reminderAt: "2030-04-05T09:00" });
    await mkTask(b, await generalOf(b), { reminderAt: "2030-04-04T09:00" });
    await req("POST", `/api/projects/${b}/dependencies`, { predecessorId: a });
    const projectsBefore = await ctx.db.unsafe("SELECT * FROM projects ORDER BY id");
    const tBefore = await taskRows();
    const pBefore = await phaseRows();

    const moved = (await move(a, "2030-01-14", "2030-04-05")).json() as MoveResultDTO;
    expect(await taskRows()).not.toEqual(tBefore);
    const kinds = await ctx.db`
      SELECT entity_type, COUNT(*) AS n FROM audit_log WHERE batch_id = ${moved.batchId!} GROUP BY entity_type ORDER BY entity_type`;
    expect(kinds).toEqual([
      { entity_type: "phase", n: 3 },
      { entity_type: "project", n: 2 },
      { entity_type: "task", n: 3 },
    ]);

    const undo = await req("POST", `/api/audit/batches/${moved.batchId}/undo`);
    expect(undo.statusCode).toBe(200);
    const strip = (rows: unknown[]) => rows.map((r) => ({ ...(r as object), updated_at: 0 }));
    expect(strip(await taskRows())).toEqual(strip(tBefore));
    expect(strip(await phaseRows())).toEqual(strip(pBefore));
    expect(strip((await ctx.db.unsafe("SELECT * FROM projects ORDER BY id")))).toEqual(strip(projectsBefore));
  });
});
