import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseDTO, PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";

type User = { cookie: string; id: number };
type Result = { task: TaskDTO; batchId: string };

let ctx: TestContext;
let viewer: User;
let pid: number;
let phaseId: number;

beforeEach(async () => {
  ctx = await setup();
  viewer = await createUser(ctx, "viewer@example.com");
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: viewer.id, role: "viewer" } });
  phaseId = (await list()).phases[0]!.id;
});
afterEach(async () => {
  await ctx.app.close();
});

const req = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object, cookie = ctx.admin) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload }) });
const list = async () => (await req("GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO;
const all = async () => (await list()).tasks;
const get = async (id: number) => (await all()).find((t) => t.id === id);
const kids = async (parentId: number) =>
  (await all()).filter((t) => t.parentId === parentId).sort((a, b) => a.orderIndex - b.orderIndex).map((t) => t.title);
const top = async (phase = phaseId) =>
  (await all()).filter((t) => t.parentId === null && t.phaseId === phase).sort((a, b) => a.orderIndex - b.orderIndex).map((t) => t.title);
const undo = (batchId: string) => req("POST", `/api/audit/batches/${batchId}/undo`, {});
const nest = (id: number, payload: object, cookie = ctx.admin) => req("POST", `/api/tasks/${id}/nest`, payload, cookie);
const promote = (id: number, payload?: object) => req("POST", `/api/tasks/${id}/promote`, payload);
const addPhase = async (name: string) =>
  ((await req("POST", `/api/projects/${pid}/phases`, { name })).json() as PhaseDTO).id;

async function mk(extra: Record<string, unknown> = {}, phase = phaseId): Promise<TaskDTO> {
  const res = await req("POST", `/api/projects/${pid}/tasks`, { phaseId: phase, title: "T", ...extra });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as { task: TaskDTO }).task;
}

describe("POST /api/tasks/:id/nest", () => {
  it("makes a top-level task a sub-task at the given place, closing the gap it leaves", async () => {
    const a = await mk({ title: "A" });
    const b = await mk({ title: "B" });
    await mk({ title: "C" });
    await mk({ title: "A1", parentId: a.id });
    await mk({ title: "A2", parentId: a.id });
    const res = await nest(b.id, { parentId: a.id, orderIndex: 1 });
    expect(res.statusCode).toBe(200);
    expect((res.json() as Result).task).toMatchObject({ id: b.id, parentId: a.id, phaseId });
    expect(await kids(a.id)).toEqual(["A1", "B", "A2"]);
    expect(await top()).toEqual(["A", "C"]);
    expect((await all()).filter((t) => t.parentId === null).map((t) => t.orderIndex).sort()).toEqual([0, 1]);
  });

  it("appends when no place is given and follows the parent into its phase", async () => {
    const other = await addPhase("Later");
    const a = await mk({ title: "A" }, other);
    await mk({ title: "A1", parentId: a.id }, other);
    const b = await mk({ title: "B" });
    expect((await nest(b.id, { parentId: a.id })).statusCode).toBe(200);
    expect(await kids(a.id)).toEqual(["A1", "B"]);
    expect((await get(b.id))!.phaseId).toBe(other);
  });

  it("drops what a sub-task can't have: in-between status, reminder and its own sub-tasks, keeping its pin", async () => {
    const a = await mk({ title: "A" });
    const b = await mk({ title: "B", reminderAt: "2030-01-10T09:00" });
    await req("PATCH", `/api/tasks/${b.id}`, { status: "in_progress", isPinned: true });
    const b1 = await mk({ title: "B1", parentId: b.id });
    expect((await nest(b.id, { parentId: a.id })).statusCode).toBe(200);
    expect(await get(b.id)).toMatchObject({ status: "todo", isPinned: true, reminderAt: null, parentId: a.id });
    expect(await get(b1.id)).toBeUndefined();
  });

  it("keeps a Done task done, and a Done parent gaining an open sub-task falls back to Review", async () => {
    const a = await mk({ title: "A" });
    await req("PATCH", `/api/tasks/${a.id}`, { status: "done" });
    const d = await mk({ title: "D" });
    await req("PATCH", `/api/tasks/${d.id}`, { status: "done" });
    expect((await nest(d.id, { parentId: a.id })).statusCode).toBe(200);
    expect((await get(d.id))!.status).toBe("done");
    expect((await get(a.id))!.status).toBe("done");
    const o = await mk({ title: "O" });
    expect((await nest(o.id, { parentId: a.id })).statusCode).toBe(200);
    expect((await get(a.id))!.status).toBe("review");
  });

  it("moves a sub-task to another task's list", async () => {
    const a = await mk({ title: "A" });
    const b = await mk({ title: "B" });
    const a1 = await mk({ title: "A1", parentId: a.id });
    await mk({ title: "A2", parentId: a.id });
    await mk({ title: "B1", parentId: b.id });
    expect((await nest(a1.id, { parentId: b.id, orderIndex: 0 })).statusCode).toBe(200);
    expect(await kids(a.id)).toEqual(["A2"]);
    expect(await kids(b.id)).toEqual(["A1", "B1"]);
    expect((await all()).find((t) => t.title === "A2")!.orderIndex).toBe(0);
  });

  it("one undo restores the task, its sub-tasks, its fields and both lists", async () => {
    const a = await mk({ title: "A" });
    const b = await mk({ title: "B", reminderAt: "2030-01-10T09:00" });
    await req("PATCH", `/api/tasks/${b.id}`, { status: "review" });
    await mk({ title: "B1", parentId: b.id });
    await mk({ title: "C" });
    const { batchId } = (await nest(b.id, { parentId: a.id })).json() as Result;
    expect((await undo(batchId)).statusCode).toBe(200);
    expect(await top()).toEqual(["A", "B", "C"]);
    expect(await get(b.id)).toMatchObject({ parentId: null, status: "review", reminderAt: "2030-01-10T09:00" });
    expect(await kids(b.id)).toEqual(["B1"]);
    expect(await kids(a.id)).toEqual([]);
  });

  it("nesting into a linked task mirrors the new sub-task into its partner", async () => {
    const a = await mk({ title: "A" });
    const p = await mk({ title: "P" });
    await req("POST", `/api/tasks/${a.id}/link-subtasks`, { targetId: p.id });
    const b = await mk({ title: "B" });
    expect((await nest(b.id, { parentId: a.id })).statusCode).toBe(200);
    expect(await kids(a.id)).toEqual(["B"]);
    expect(await kids(p.id)).toEqual(["B"]);
  });

  it("refuses itself, a sub-task as parent, another board, a linked task and a mirrored sub-task", async () => {
    const a = await mk({ title: "A" });
    const a1 = await mk({ title: "A1", parentId: a.id });
    const b = await mk({ title: "B" });
    expect((await nest(a.id, { parentId: a.id })).statusCode).toBe(400);
    expect((await nest(b.id, { parentId: a1.id })).statusCode).toBe(400);
    expect((await nest(a1.id, { parentId: a.id })).statusCode).toBe(400);
    const other = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
    const otherPhase = ((await req("GET", `/api/projects/${other}/phases`)).json() as PhaseListDTO).phases[0]!.id;
    const foreign = ((await req("POST", `/api/projects/${other}/tasks`, { phaseId: otherPhase, title: "F" })).json() as Result).task;
    expect((await nest(b.id, { parentId: foreign.id })).statusCode).toBe(400);
    const p = await mk({ title: "P" });
    await req("POST", `/api/tasks/${a.id}/link-subtasks`, { targetId: p.id });
    expect((await nest(a.id, { parentId: b.id })).statusCode).toBe(400);
    expect((await nest(a1.id, { parentId: b.id })).statusCode).toBe(400);
    expect(await top()).toEqual(["A", "B", "P"]);
  });

  it("needs editor access", async () => {
    const a = await mk({ title: "A" });
    const b = await mk({ title: "B" });
    expect((await nest(b.id, { parentId: a.id }, viewer.cookie)).statusCode).toBe(403);
  });
});

describe("POST /api/tasks/:id/promote with a place", () => {
  it("lands at the given index of another phase", async () => {
    const other = await addPhase("Later");
    const a = await mk({ title: "A" });
    const a1 = await mk({ title: "A1", parentId: a.id });
    await mk({ title: "X" }, other);
    await mk({ title: "Y" }, other);
    const res = await promote(a1.id, { phaseId: other, orderIndex: 1 });
    expect(res.statusCode).toBe(200);
    expect(await top(other)).toEqual(["X", "A1", "Y"]);
    expect(await kids(a.id)).toEqual([]);
  });

  it("lands at the given index of its own phase", async () => {
    const a = await mk({ title: "A" });
    await mk({ title: "B" });
    const a1 = await mk({ title: "A1", parentId: a.id });
    expect((await promote(a1.id, { orderIndex: 0 })).statusCode).toBe(200);
    expect(await top()).toEqual(["A1", "A", "B"]);
  });
});
