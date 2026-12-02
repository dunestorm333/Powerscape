import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { addUnscheduledPhase, as, callTool, createApiKey, createOutsider, createProject, createUser, setup, toolOk, type TestContext } from "./helpers.js";
import type { TaskResultDTO } from "../src/services/taskService.js";

let ctx: TestContext;
let alpha: number;
let beta: number;

beforeEach(async () => {
  ctx = await setup();
  alpha = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  beta = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
});
afterEach(async () => {
  await ctx.app.close();
});

async function task(projectId: number, title: string, cookie = ctx.admin): Promise<number> {
  const phase = ((await as(ctx, cookie, { method: "GET", url: `/api/projects/${projectId}/phases` })).json() as PhaseListDTO).phases[0]!.id;
  const res = await as(ctx, cookie, { method: "POST", url: `/api/projects/${projectId}/tasks`, payload: { phaseId: phase, title } });
  return (res.json() as TaskResultDTO).task.id;
}
const block = (blocked: number, blockerId: number, cookie = ctx.admin) =>
  as(ctx, cookie, { method: "POST", url: `/api/tasks/${blocked}/blockers`, payload: { blockerId } });
const unblock = (blocked: number, blocker: number, cookie = ctx.admin) =>
  as(ctx, cookie, { method: "DELETE", url: `/api/tasks/${blocked}/blockers/${blocker}` });
const get = async (id: number, cookie = ctx.admin) => {
  const all = (await as(ctx, cookie, { method: "GET", url: "/api/tasks" })).json() as TaskDTO[];
  return all.find((t) => t.id === id)!;
};

describe("blocker tasks", () => {
  it("link two tasks across projects, shown on both ends until removed", async () => {
    const a = await task(alpha, "Design");
    const b = await task(beta, "Build");
    const res = await block(b, a);
    expect(res.statusCode).toBe(201);
    expect((res.json() as TaskDTO).blockedBy).toEqual([{ taskId: a, title: "Design", done: false, projectId: alpha, place: "roadmap", available: true }]);
    expect((await get(a)).blocking).toMatchObject([{ taskId: b, title: "Build" }]);

    // Done blockers stop holding the task up.
    await as(ctx, ctx.admin, { method: "PATCH", url: `/api/tasks/${a}`, payload: { status: "done" } });
    expect((await get(b)).blockedBy[0]!.done).toBe(true);

    expect((await unblock(b, a)).statusCode).toBe(200);
    expect((await get(b)).blockedBy).toEqual([]);
    expect((await unblock(b, a)).statusCode).toBe(404);
  });

  it("refuse a task blocking itself, a pair twice, and loops", async () => {
    const a = await task(alpha, "A");
    const b = await task(alpha, "B");
    const c = await task(alpha, "C");
    expect((await block(a, a)).statusCode).toBe(400);
    expect((await block(b, a)).statusCode).toBe(201);
    expect((await block(b, a)).statusCode).toBe(409);
    expect((await block(c, b)).statusCode).toBe(201);
    expect((await block(a, c)).statusCode).toBe(400);
  });

  it("need edit rights on the blocked task, and hide a blocker the reader can't see", async () => {
    const outsider = await createOutsider(ctx, "out@example.com");
    const theirs = await task((await myBoard(outsider.cookie)), "Private", outsider.cookie);
    const a = await task(alpha, "A");
    // The outsider can't see Alpha, so can't block a task there.
    expect((await block(a, theirs, outsider.cookie)).statusCode).toBe(404);
    // A viewer of the blocked task's project can't link it.
    const viewer = await createUser(ctx, "viewer@example.com");
    const b = await task(alpha, "B");
    expect((await block(b, a, viewer.cookie)).statusCode).toBe(403);

    // A Personal Board task blocks a roadmap task: other readers see the blocker as unavailable.
    const mine = await task(await myBoard(ctx.admin), "Mine");
    expect((await block(a, mine)).statusCode).toBe(201);
    expect((await get(a, viewer.cookie)).blockedBy).toEqual([{ taskId: mine, title: "", done: false, projectId: null, place: null, available: false }]);
  });

  it("go when either task is deleted", async () => {
    const a = await task(alpha, "A");
    const b = await task(alpha, "B");
    await block(b, a);
    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${a}` });
    expect((await get(b)).blockedBy).toEqual([]);
  });
});

const firstPhase = async (projectId: number) =>
  ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${projectId}/phases` })).json() as PhaseListDTO).phases[0]!.id;
const taskIn = async (projectId: number, phaseId: number, title: string): Promise<number> =>
  ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${projectId}/tasks`, payload: { phaseId, title } })).json() as TaskResultDTO).task.id;
const blockOnPhase = (blocked: number, phaseId: number, cookie = ctx.admin) =>
  as(ctx, cookie, { method: "POST", url: `/api/tasks/${blocked}/blockers`, payload: { phaseId } });
const unblockPhase = (blocked: number, phaseId: number, cookie = ctx.admin) =>
  as(ctx, cookie, { method: "DELETE", url: `/api/tasks/${blocked}/phase-blockers/${phaseId}` });

describe("blocker phases", () => {
  it("hold a task up until every task in the phase is done, across projects, until removed", async () => {
    const design = await firstPhase(alpha);
    const a1 = await task(alpha, "Sketch");
    const a2 = await task(alpha, "Review");
    const b = await task(beta, "Build");
    const res = await blockOnPhase(b, design);
    expect(res.statusCode).toBe(201);
    expect((res.json() as TaskDTO).blockedByPhases).toEqual([
      { phaseId: design, title: "General", projectId: alpha, projectName: "Alpha", place: "roadmap", done: false, available: true },
    ]);

    // One open task still holds it up; the last one done releases it.
    await as(ctx, ctx.admin, { method: "PATCH", url: `/api/tasks/${a1}`, payload: { status: "done" } });
    expect((await get(b)).blockedByPhases[0]!.done).toBe(false);
    await as(ctx, ctx.admin, { method: "PATCH", url: `/api/tasks/${a2}`, payload: { status: "done" } });
    expect((await get(b)).blockedByPhases[0]!.done).toBe(true);

    expect((await blockOnPhase(b, design)).statusCode).toBe(409);
    expect((await unblockPhase(b, design)).statusCode).toBe(200);
    expect((await get(b)).blockedByPhases).toEqual([]);
    expect((await unblockPhase(b, design)).statusCode).toBe(404);
  });

  it("refuse a task's own phase and loops through the phase's tasks", async () => {
    const general = await firstPhase(alpha);
    const later = await addUnscheduledPhase(ctx, ctx.admin, alpha, "Later");
    const a = await task(alpha, "A");
    const l = await taskIn(alpha, later, "L");
    expect((await blockOnPhase(a, general)).statusCode).toBe(400);
    // L waits on A; A then can't wait on L's phase, nor on L itself through it.
    expect((await block(l, a)).statusCode).toBe(201);
    expect((await blockOnPhase(a, later)).statusCode).toBe(400);
    // The other way round: once A waits on Later, no task in Later may make A's blocker wait on it.
    expect((await unblock(l, a)).statusCode).toBe(200);
    expect((await blockOnPhase(a, later)).statusCode).toBe(201);
    expect((await block(l, a)).statusCode).toBe(400);
  });

  it("need edit rights on the task and sight of the phase, and hide a phase the reader can't see", async () => {
    const outsider = await createOutsider(ctx, "out@example.com");
    const theirs = await task(await myBoard(outsider.cookie), "Private", outsider.cookie);
    expect((await blockOnPhase(theirs, await firstPhase(alpha), outsider.cookie)).statusCode).toBe(404);
    const viewer = await createUser(ctx, "viewer@example.com");
    const b = await task(beta, "B");
    expect((await blockOnPhase(b, await firstPhase(alpha), viewer.cookie)).statusCode).toBe(403);

    const mineBoard = await myBoard(ctx.admin);
    await task(mineBoard, "Mine");
    expect((await blockOnPhase(b, await firstPhase(mineBoard))).statusCode).toBe(201);
    expect((await get(b, viewer.cookie)).blockedByPhases).toEqual([
      { phaseId: await firstPhase(mineBoard), title: "", projectId: null, projectName: "", place: null, done: false, available: false },
    ]);
  });

  it("are set and removed through MCP", async () => {
    const key = await createApiKey(ctx, ctx.admin);
    const design = await firstPhase(alpha);
    await task(alpha, "A");
    const b = await task(beta, "B");
    expect((await toolOk(ctx, key, "set_task_blocker", { taskId: b, phaseId: design })).task.blockedByPhases).toEqual([
      { phaseId: design, name: "General", projectName: "Alpha", done: false, available: true },
    ]);
    expect((await callTool(ctx, key, "set_task_blocker", { taskId: b, phaseId: design, blockerId: b })).isError).toBe(true);
    expect((await toolOk(ctx, key, "set_task_blocker", { taskId: b, phaseId: design, remove: true })).task.blockedByPhases).toBeUndefined();
  });
});

describe("set_task_blocker", () => {
  it("adds and removes a wait through MCP, and get_task shows it", async () => {
    const key = await createApiKey(ctx, ctx.admin);
    const a = await task(alpha, "A");
    const b = await task(beta, "B");
    expect((await toolOk(ctx, key, "set_task_blocker", { taskId: b, blockerId: a })).task.blockedBy).toEqual([
      { taskId: a, title: "A", done: false, available: true },
    ]);
    expect((await toolOk(ctx, key, "get_task", { taskId: a })).task.blocking).toMatchObject([{ taskId: b }]);
    expect((await toolOk(ctx, key, "set_task_blocker", { taskId: b, blockerId: a, remove: true })).task.blockedBy).toBeUndefined();
  });
});

async function myBoard(cookie: string): Promise<number> {
  return ((await as(ctx, cookie, { method: "GET", url: "/api/personal-project" })).json() as { project: { id: number } }).project.id;
}
