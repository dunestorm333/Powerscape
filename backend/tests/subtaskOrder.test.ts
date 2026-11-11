import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseDTO, PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";
import type { TaskResultDTO } from "../src/services/taskService.js";

/** Phase 6.45: reordering sub-tasks within their parent. */

type User = { cookie: string; id: number };

let ctx: TestContext;
let pid: number;
let general: number;
let editor: User;

beforeEach(async () => {
  ctx = await setup();
  editor = await createUser(ctx, "editor@example.com");
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: editor.id, role: "editor" } });
  general = (await list()).phases[0]!.id;
});
afterEach(async () => {
  await ctx.app.close();
});

const req = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: object, cookie = ctx.admin) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload }) });
const list = async (cookie = ctx.admin) => (await req("GET", `/api/projects/${pid}/phases`, undefined, cookie)).json() as PhaseListDTO;
const kids = async (parentId: number, cookie = ctx.admin) =>
  (await list(cookie)).tasks.filter((t) => t.parentId === parentId).sort((a, b) => a.orderIndex - b.orderIndex);
const titles = async (parentId: number, cookie = ctx.admin) => (await kids(parentId, cookie)).map((t) => t.title);
const indexes = async (parentId: number) => (await kids(parentId)).map((t) => t.orderIndex);
const tops = async () => (await list()).tasks.filter((t) => t.parentId === null).sort((a, b) => a.orderIndex - b.orderIndex);
const undo = (batchId: string) => req("POST", `/api/audit/batches/${batchId}/undo`, {});
const move = async (id: number, orderIndex: number, cookie = ctx.admin) => {
  const res = await req("PATCH", `/api/tasks/${id}`, { orderIndex }, cookie);
  expect(res.statusCode).toBe(200);
  return res.json() as TaskResultDTO;
};

async function mk(extra: Record<string, unknown> = {}, phaseId = general): Promise<TaskDTO> {
  const res = await req("POST", `/api/projects/${pid}/tasks`, { phaseId, title: "T", ...extra });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as TaskResultDTO).task;
}

/** A task with sub-tasks A, B, C, D (in that order), and a second task after it. */
async function family(phaseId = general) {
  const parent = await mk({ title: "Parent" }, phaseId);
  const subs: TaskDTO[] = [];
  for (const title of ["A", "B", "C", "D"]) subs.push(await mk({ title, parentId: parent.id }, phaseId));
  const other = await mk({ title: "Other" }, phaseId);
  return { parent, subs, other };
}

describe("reordering sub-tasks", () => {
  it("places a sub-task between the right siblings, keeps the order contiguous, and leaves the cards alone", async () => {
    const { parent, subs, other } = await family();
    // D before B: index 1 among the siblings once D is taken out.
    await move(subs[3]!.id, 1);
    expect(await titles(parent.id)).toEqual(["A", "D", "B", "C"]);
    expect(await indexes(parent.id)).toEqual([0, 1, 2, 3]);
    // A to the end.
    await move(subs[0]!.id, 3);
    expect(await titles(parent.id)).toEqual(["D", "B", "C", "A"]);
    expect((await tops()).map((t) => t.id)).toEqual([parent.id, other.id]);
  });

  it("is shared: another user sees the saved order", async () => {
    const { parent, subs } = await family();
    await move(subs[2]!.id, 0, editor.cookie);
    expect(await titles(parent.id)).toEqual(["C", "A", "B", "D"]);
    expect(await titles(parent.id, editor.cookie)).toEqual(["C", "A", "B", "D"]);
  });

  it("new sub-tasks still go at the end", async () => {
    const { parent, subs } = await family();
    await move(subs[3]!.id, 0);
    await mk({ title: "E", parentId: parent.id });
    expect(await titles(parent.id)).toEqual(["D", "A", "B", "C", "E"]);
  });

  it("is one undoable step", async () => {
    const { parent, subs } = await family();
    const { batchId } = await move(subs[0]!.id, 2);
    expect(await titles(parent.id)).toEqual(["B", "C", "A", "D"]);
    expect((await undo(batchId)).statusCode).toBe(200);
    expect(await titles(parent.id)).toEqual(["A", "B", "C", "D"]);
    expect(await indexes(parent.id)).toEqual([0, 1, 2, 3]);
  });

  it("works while the phase is blocked", async () => {
    const next = ((await req("POST", `/api/projects/${pid}/phases`, { name: "Next" })).json() as PhaseDTO).id;
    const { parent, subs } = await family(next);
    await mk({ title: "Open work" });
    await req("POST", `/api/phases/${next}/dependencies`, { predecessorId: general });
    expect((await list()).phases.find((p) => p.id === next)!.isBlocked).toBe(true);
    await move(subs[1]!.id, 3);
    expect(await titles(parent.id)).toEqual(["A", "C", "D", "B"]);
  });

  it("reorders the shared list of linked tasks on both, as one undo step", async () => {
    const { parent, subs } = await family();
    const copy = (await mk({ title: "Partner" })) as TaskDTO;
    expect((await req("POST", `/api/tasks/${parent.id}/link-subtasks`, { targetId: copy.id })).statusCode).toBe(200);
    expect(await titles(copy.id)).toEqual(["A", "B", "C", "D"]);
    const { batchId } = await move(subs[3]!.id, 0);
    expect(await titles(parent.id)).toEqual(["D", "A", "B", "C"]);
    expect(await titles(copy.id)).toEqual(["D", "A", "B", "C"]);
    expect((await undo(batchId)).statusCode).toBe(200);
    expect(await titles(parent.id)).toEqual(["A", "B", "C", "D"]);
    expect(await titles(copy.id)).toEqual(["A", "B", "C", "D"]);
    // And from the other section.
    const mirroredB = (await kids(copy.id)).find((t) => t.title === "B")!;
    await move(mirroredB.id, 3);
    expect(await titles(copy.id)).toEqual(["A", "C", "D", "B"]);
    expect(await titles(parent.id)).toEqual(["A", "C", "D", "B"]);
  });

  it("duplicating a task copies its sub-tasks in their saved order", async () => {
    const { subs, parent } = await family();
    await move(subs[3]!.id, 0);
    await move(subs[0]!.id, 3);
    const copy = ((await (await req("POST", `/api/tasks/${parent.id}/duplicate`)).json()) as TaskResultDTO).task;
    expect(await titles(copy.id)).toEqual(["D", "B", "C", "A"]);
    expect(await indexes(copy.id)).toEqual([0, 1, 2, 3]);
  });

  it("promoting one leaves the rest in order and contiguous", async () => {
    const { parent, subs } = await family();
    await move(subs[3]!.id, 0);
    expect((await req("POST", `/api/tasks/${subs[1]!.id}/promote`)).statusCode).toBe(200);
    expect(await titles(parent.id)).toEqual(["D", "A", "C"]);
    expect(await indexes(parent.id)).toEqual([0, 1, 2]);
  });

  it("deleting one leaves the rest in order and contiguous", async () => {
    const { parent, subs } = await family();
    await move(subs[3]!.id, 0);
    expect((await req("DELETE", `/api/tasks/${subs[0]!.id}`)).statusCode).toBe(200);
    expect(await titles(parent.id)).toEqual(["D", "B", "C"]);
    expect(await indexes(parent.id)).toEqual([0, 1, 2]);
  });
});
