import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseDTO, PhaseListDTO } from "@powerscape/shared";
import { LINK_NEEDS_SCHEDULE } from "../src/services/phaseDependencyService.js";
import { addUnscheduledPhase, as, callTool, createApiKey, createProject, createUser, setup, toolOk, type TestContext } from "./helpers.js";

// New roadmap phases have no dates until a project owner or admin schedules them.
// 2030-01-07 is a Monday.

type User = { cookie: string; id: number };
let ctx: TestContext;
let pid: number;
let general: number;
let owner: User, editor: User;

const call = (cookie: string, method: "GET" | "POST", url: string, payload?: object) => as(ctx, cookie, { method, url, ...(payload ? { payload } : {}) });
const phaseOf = async (id: number): Promise<PhaseDTO> =>
  ((await call(owner.cookie, "GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).phases.find((p) => p.id === id)!;
const dates = async (id: number) => {
  const p = await phaseOf(id);
  return { startDate: p.startDate, endDate: p.endDate };
};
const UNSCHEDULED = { startDate: null, endDate: null };

beforeEach(async () => {
  ctx = await setup();
  owner = await createUser(ctx, "owner@example.com");
  editor = await createUser(ctx, "editor@example.com");
  pid = await createProject(ctx, owner.cookie, "Alpha", "2030-01-07", "2030-03-29");
  general = ((await call(owner.cookie, "GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).phases[0]!.id;
  await call(owner.cookie, "POST", `/api/projects/${pid}/members`, { userId: editor.id, role: "editor" });
});
afterEach(async () => {
  await ctx.app.close();
});

describe("a new phase", () => {
  it("has no dates, in the app and through MCP, and is On track", async () => {
    const id = await addUnscheduledPhase(ctx, owner.cookie, pid, "Build");
    expect(await phaseOf(id)).toMatchObject({ ...UNSCHEDULED, escalation: "on_track" });
    const created = await toolOk(ctx, await createApiKey(ctx, owner.cookie), "create_phase", { projectId: pid, name: "Ship" });
    expect(created.phase).toMatchObject(UNSCHEDULED);
  });

  it("refuses dates through MCP too", async () => {
    const result = await callTool(ctx, await createApiKey(ctx, owner.cookie), "create_phase", { projectId: pid, name: "X", startDate: "2030-02-04", endDate: "2030-02-08" });
    expect(result.isError).toBe(true);
  });
});

describe("scheduling a new phase", () => {
  it("is done by the owner with the Schedule dialog's endpoint, alongside dated phases, and undone in one step", async () => {
    const id = await addUnscheduledPhase(ctx, owner.cookie, pid, "Build");
    const body = { phases: [{ id, startDate: "2030-02-04", endDate: "2030-02-15" }, { id: general, startDate: "2030-01-07", endDate: "2030-02-01" }] };
    const preview = await call(owner.cookie, "POST", `/api/projects/${pid}/phases/schedule/preview`, body);
    expect(preview.statusCode).toBe(200);
    expect(await dates(id)).toEqual(UNSCHEDULED);
    const saved = await call(owner.cookie, "POST", `/api/projects/${pid}/phases/schedule`, body);
    expect(saved.statusCode).toBe(200);
    expect(await dates(id)).toEqual({ startDate: "2030-02-04", endDate: "2030-02-15" });
    expect(await dates(general)).toEqual({ startDate: "2030-01-07", endDate: "2030-02-01" });
    expect((await call(owner.cookie, "POST", `/api/audit/batches/${(saved.json() as { batchId: string }).batchId}/undo`)).statusCode).toBe(200);
    expect(await dates(id)).toEqual(UNSCHEDULED);
    expect(await dates(general)).toEqual({ startDate: "2030-01-07", endDate: "2030-03-29" });
  });

  it("through a phase move needs both dates", async () => {
    const id = await addUnscheduledPhase(ctx, owner.cookie, pid, "Build");
    expect((await call(owner.cookie, "POST", `/api/phases/${id}/move`, { endDate: "2030-02-08" })).statusCode).toBe(400);
    expect((await call(owner.cookie, "POST", `/api/phases/${id}/move`, { startDate: "2030-02-04", endDate: "2030-02-08" })).statusCode).toBe(200);
    expect(await dates(id)).toEqual({ startDate: "2030-02-04", endDate: "2030-02-08" });
  });

  it("is refused to an editor, who may still preview it", async () => {
    const id = await addUnscheduledPhase(ctx, owner.cookie, pid, "Build");
    expect((await call(editor.cookie, "POST", `/api/phases/${id}/move`, { startDate: "2030-02-04", endDate: "2030-02-08" })).statusCode).toBe(403);
    const body = { phases: [{ id, startDate: "2030-02-04", endDate: "2030-02-08" }] };
    expect((await call(editor.cookie, "POST", `/api/projects/${pid}/phases/schedule`, body)).statusCode).toBe(403);
    expect((await call(editor.cookie, "POST", `/api/phases/${id}/move/preview`, { startDate: "2030-02-04", endDate: "2030-02-08" })).statusCode).toBe(200);
    const mcp = await callTool(ctx, await createApiKey(ctx, editor.cookie), "apply_phase_move", { phaseId: id, startDate: "2030-02-04", endDate: "2030-02-08" });
    expect(mcp.isError).toBe(true);
    expect(await dates(id)).toEqual(UNSCHEDULED);
  });
});

describe("an unscheduled phase", () => {
  it("can't block another phase until it is scheduled, in the app or through MCP", async () => {
    const id = await addUnscheduledPhase(ctx, owner.cookie, pid, "Build");
    const other = await addUnscheduledPhase(ctx, owner.cookie, pid, "Ship");
    for (const phase of [general, other]) {
      const res = await call(owner.cookie, "POST", `/api/phases/${phase}/dependencies`, { predecessorId: id });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: LINK_NEEDS_SCHEDULE });
    }
    const mcp = await callTool(ctx, await createApiKey(ctx, owner.cookie), "add_phase_dependency", { phaseId: general, predecessorId: id });
    expect(mcp.isError).toBe(true);
    await call(owner.cookie, "POST", `/api/phases/${id}/move`, { startDate: "2030-04-01", endDate: "2030-04-05" });
    expect((await call(owner.cookie, "POST", `/api/phases/${other}/dependencies`, { predecessorId: id })).statusCode).toBe(201);
  });

  it("can wait on a scheduled phase, stays unscheduled, and reads as blocked", async () => {
    const id = await addUnscheduledPhase(ctx, owner.cookie, pid, "Build");
    await call(owner.cookie, "POST", `/api/projects/${pid}/tasks`, { phaseId: general, title: "Open" });
    const res = await call(owner.cookie, "POST", `/api/phases/${id}/dependencies`, { predecessorId: general });
    expect(res.statusCode).toBe(201);
    expect(await dates(id)).toEqual(UNSCHEDULED);
    expect(await phaseOf(id)).toMatchObject({ isBlocked: true, waitingOn: ["General"] });
    // A project move carries only the dated phase, and the link stays.
    expect((await call(owner.cookie, "POST", `/api/projects/${pid}/move`, { startDate: "2030-01-14", predictedEndDate: "2030-04-05" })).statusCode).toBe(200);
    expect(await dates(id)).toEqual(UNSCHEDULED);
  });

  it("that waits on a scheduled phase can't be scheduled to start before it ends", async () => {
    const id = await addUnscheduledPhase(ctx, owner.cookie, pid, "Build");
    await call(owner.cookie, "POST", `/api/phases/${id}/dependencies`, { predecessorId: general });
    // General runs 2030-01-07 to 2030-03-29.
    const early = await call(owner.cookie, "POST", `/api/phases/${id}/move`, { startDate: "2030-03-04", endDate: "2030-03-08" });
    expect(early.statusCode).toBe(409);
    expect(early.json().details).toMatchObject({ earliestStart: "2030-03-30" });
    const body = { phases: [{ id, startDate: "2030-03-04", endDate: "2030-03-08" }] };
    expect((await call(owner.cookie, "POST", `/api/projects/${pid}/phases/schedule`, body)).statusCode).toBe(409);
    expect(await dates(id)).toEqual(UNSCHEDULED);
    // Moving General earlier in the same save makes room.
    const both = { phases: [{ id: general, startDate: "2030-01-07", endDate: "2030-03-01" }, { id, startDate: "2030-03-04", endDate: "2030-03-08" }] };
    expect((await call(owner.cookie, "POST", `/api/projects/${pid}/phases/schedule`, both)).statusCode).toBe(200);
    expect(await dates(id)).toEqual({ startDate: "2030-03-04", endDate: "2030-03-08" });
  });

  it("stays unscheduled through a project move, which carries only dated phases", async () => {
    const id = await addUnscheduledPhase(ctx, owner.cookie, pid, "Build");
    const moved = await call(owner.cookie, "POST", `/api/projects/${pid}/move`, { startDate: "2030-01-14", predictedEndDate: "2030-04-05" });
    expect(moved.statusCode).toBe(200);
    expect(await dates(id)).toEqual(UNSCHEDULED);
    expect(await dates(general)).toEqual({ startDate: "2030-01-14", endDate: "2030-04-05" });
  });

  it("never moves the project's dates, and its tasks and reminders work as usual", async () => {
    const id = await addUnscheduledPhase(ctx, owner.cookie, pid, "Build");
    const task = await call(owner.cookie, "POST", `/api/projects/${pid}/tasks`, { phaseId: id, title: "T", reminderAt: "2030-02-01T09:00" });
    expect(task.statusCode).toBe(201);
    const project = ((await call(owner.cookie, "GET", `/api/projects/${pid}`)).json() as { project: { startDate: string; predictedEndDate: string } }).project;
    expect(project).toMatchObject({ startDate: "2030-01-07", predictedEndDate: "2030-03-29" });
    expect((await phaseOf(id)).escalation).toBe("on_track");
  });
});

describe("project progress", () => {
  it("leaves out the tasks of an unscheduled phase, in a project's phases and in the project list", async () => {
    const id = await addUnscheduledPhase(ctx, owner.cookie, pid, "Build");
    const add = (phaseId: number, status: string) => call(owner.cookie, "POST", `/api/projects/${pid}/tasks`, { phaseId, title: "T", status });
    await add(general, "done");
    await add(general, "todo");
    await add(id, "todo");
    await add(id, "todo");

    const phases = (await call(owner.cookie, "GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO;
    expect(phases.progress).toMatchObject({ done: 1, total: 2, percent: 50 });
    // The unscheduled phase still reports its own tasks.
    expect(phases.phases.find((p) => p.id === id)!.progress.total).toBe(2);
    const list = (await call(owner.cookie, "GET", "/api/projects")).json() as { projects: { id: number; progress: { done: number; total: number } }[] };
    expect(list.projects.find((p) => p.id === pid)!.progress).toMatchObject({ done: 1, total: 2 });
  });
});


describe("removing a phase's schedule", () => {
  it("makes it unscheduled again with the Schedule dialog's save, drops the links of phases that waited on it, and undoes in one step", async () => {
    const build = await addUnscheduledPhase(ctx, owner.cookie, pid, "Build");
    const scheduled = await call(owner.cookie, "POST", `/api/projects/${pid}/phases/schedule`, {
      phases: [{ id: general, startDate: "2030-01-07", endDate: "2030-02-01" }, { id: build, startDate: "2030-02-04", endDate: "2030-02-15" }],
    });
    expect(scheduled.statusCode).toBe(200);
    expect((await call(owner.cookie, "POST", `/api/phases/${build}/dependencies`, { predecessorId: general })).statusCode).toBe(201);

    // Only the owner or an admin may; an editor can preview it.
    const body = { phases: [], unschedule: [general] };
    expect((await call(editor.cookie, "POST", `/api/projects/${pid}/phases/schedule`, body)).statusCode).toBe(403);
    expect((await call(editor.cookie, "POST", `/api/projects/${pid}/phases/schedule/preview`, body)).statusCode).toBe(200);
    expect(await dates(general)).toEqual({ startDate: "2030-01-07", endDate: "2030-02-01" });

    const removed = await call(owner.cookie, "POST", `/api/projects/${pid}/phases/schedule`, body);
    expect(removed.statusCode).toBe(200);
    expect(await dates(general)).toEqual(UNSCHEDULED);
    expect(await dates(build)).toEqual({ startDate: "2030-02-04", endDate: "2030-02-15" });
    expect(((await call(owner.cookie, "GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).dependencies).toEqual([]);

    // Not twice, and never with dates in the same save.
    expect((await call(owner.cookie, "POST", `/api/projects/${pid}/phases/schedule`, body)).statusCode).toBe(400);
    const both = { phases: [{ id: build, startDate: "2030-02-04", endDate: "2030-02-15" }], unschedule: [build] };
    expect((await call(owner.cookie, "POST", `/api/projects/${pid}/phases/schedule`, both)).statusCode).toBe(400);

    const undone = await call(owner.cookie, "POST", `/api/audit/batches/${(removed.json() as { batchId: string }).batchId}/undo`);
    expect(undone.statusCode, undone.body).toBe(200);
    expect(await dates(general)).toEqual({ startDate: "2030-01-07", endDate: "2030-02-01" });
    expect(((await call(owner.cookie, "GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).dependencies).toHaveLength(1);
  });
});
