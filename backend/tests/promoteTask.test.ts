import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, createOutsider, createUser, setup, value, type TestContext } from "./helpers.js";

type User = { cookie: string; id: number };
type Promoted = { task: TaskDTO; batchId: string };

let ctx: TestContext;
let editor: User;
let viewer: User;
let outsider: User;
let pid: number;
let phaseId: number;

beforeEach(async () => {
  ctx = await setup();
  editor = await createUser(ctx, "editor@example.com");
  viewer = await createUser(ctx, "viewer@example.com");
  outsider = await createOutsider(ctx, "outsider@example.com");
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  for (const [u, role] of [[editor, "editor"], [viewer, "viewer"]] as const) {
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: u.id, role } });
  }
  phaseId = (await list()).phases[0]!.id;
});
afterEach(async () => {
  await ctx.app.close();
});

const req = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: object, cookie = ctx.admin) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload }) });
const list = async (projectId = pid, cookie = ctx.admin) =>
  (await req("GET", `/api/projects/${projectId}/phases`, undefined, cookie)).json() as PhaseListDTO;
const all = async () => (await list()).tasks;
const get = async (id: number) => (await all()).find((t) => t.id === id)!;
const kids = async (parentId: number) => (await all()).filter((t) => t.parentId === parentId).sort((a, b) => a.orderIndex - b.orderIndex);
const top = async () => (await all()).filter((t) => t.parentId === null).sort((a, b) => a.orderIndex - b.orderIndex);
const names = async () => (await top()).map((t) => t.title);
const undo = (batchId: string, cookie = ctx.admin) => req("POST", `/api/audit/batches/${batchId}/undo`, {}, cookie);
const promote = (id: number, cookie = ctx.admin) => req("POST", `/api/tasks/${id}/promote`, undefined, cookie);
const patch = (id: number, payload: object) => req("PATCH", `/api/tasks/${id}`, payload);

async function mk(extra: Record<string, unknown> = {}, projectId = pid, phase = phaseId, cookie = ctx.admin): Promise<TaskDTO> {
  const res = await req("POST", `/api/projects/${projectId}/tasks`, { phaseId: phase, title: "T", ...extra }, cookie);
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as { task: TaskDTO }).task;
}

describe("POST /api/tasks/:id/promote", () => {
  it("makes the sub-task top-level in the same phase, directly after its former parent", async () => {
    const a = await mk({ title: "A" });
    await mk({ title: "B" });
    const c = await mk({ title: "C", parentId: a.id });
    await mk({ title: "D", parentId: a.id });
    const res = await promote(c.id);
    expect(res.statusCode).toBe(200);
    const { task, batchId } = res.json() as Promoted;
    expect(batchId).toBeTruthy();
    expect(task).toMatchObject({ id: c.id, parentId: null, phaseId });
    expect(await names()).toEqual(["A", "C", "B"]);
    expect((await top()).map((t) => t.orderIndex)).toEqual([0, 1, 2]);
    // The former parent's remaining sub-tasks keep their order and close the gap.
    expect((await kids(a.id)).map((k) => [k.title, k.orderIndex])).toEqual([["D", 0]]);
  });

  it("keeps title, description and owner", async () => {
    const t = await mk({ title: "Write spec", description: "details", ownerId: editor.id });
    const sub = await mk({ title: "Step", description: "details", ownerId: editor.id, parentId: t.id });
    const { task } = (await promote(sub.id)).json() as Promoted;
    expect(task).toMatchObject({
      title: "Step",
      description: "details",
      ownerId: editor.id,
      phaseId,
      reminderAt: null,
    });
  });

  it("a done sub-task keeps status done and completed_at, and can then be moved to in_progress / review", async () => {
    const t = await mk({ title: "P" });
    const sub = await mk({ title: "S", parentId: t.id });
    await patch(sub.id, { status: "done" });
    const doneAt = (await get(sub.id)).completedAt;
    const res = await promote(sub.id);
    expect(res.statusCode).toBe(200);
    expect(await get(sub.id)).toMatchObject({ parentId: null, status: "done", completedAt: doneAt });
    await patch(sub.id, { status: "in_progress" });
    expect(await get(sub.id)).toMatchObject({ status: "in_progress", completedAt: null });
    await patch(sub.id, { status: "review" });
    expect((await get(sub.id)).status).toBe("review");
  });

  it("an open sub-task is promoted to any of the later steps like any task", async () => {
    const t = await mk({ title: "P" });
    const sub = await mk({ title: "S", parentId: t.id });
    await promote(sub.id);
    await patch(sub.id, { status: "in_progress" });
    expect((await get(sub.id)).status).toBe("in_progress");
  });

  it("leaves the phase dates unchanged", async () => {
    const before = (await list()).phases[0]!;
    const t = await mk({ title: "P" });
    const sub = await mk({ title: "S", parentId: t.id });
    const res = await promote(sub.id);
    expect(res.statusCode).toBe(200);
    expect((await list()).phases[0]).toMatchObject({ startDate: before.startDate, endDate: before.endDate });
  });

  it("comes out untagged, as sub-tasks have no tags, and can then be tagged", async () => {
    const tag = (await req("POST", "/api/tags", { name: "bug", color: "#112233" })).json() as { id: number };
    const t = await mk({ title: "P" });
    const sub = await mk({ title: "S", parentId: t.id });
    expect((await req("PUT", `/api/tasks/${sub.id}/tags`, { tagIds: [tag.id] })).statusCode).toBe(400);
    const res = await promote(sub.id);
    expect(res.statusCode).toBe(200);
    expect(await get(sub.id)).toMatchObject({ tagIds: [] });
    expect((await req("PUT", `/api/tasks/${sub.id}/tags`, { tagIds: [tag.id] })).statusCode).toBe(200);
    expect(await get(sub.id)).toMatchObject({ tagIds: [tag.id] });
  });

  it("can then have sub-tasks of its own", async () => {
    const t = await mk({ title: "P" });
    const sub = await mk({ title: "S", parentId: t.id });
    await promote(sub.id);
    const lighter = await mk({ title: "Step one", parentId: sub.id });
    await mk({ title: "Step two", parentId: sub.id });
    expect((await kids(sub.id)).map((k) => k.title)).toEqual(["Step one", "Step two"]);
    expect(await get(lighter.id)).toMatchObject({ parentId: sub.id, phaseId });
    // Progress counts them all, as in any task.
    expect((await list()).phases[0]!.progress).toEqual({ done: 0, total: 4, percent: 0 });
  });

  it("one undo puts it back under its parent with its order restored; redo promotes it again", async () => {
    const a = await mk({ title: "A" });
    await mk({ title: "B" });
    const sub = await mk({ title: "S", parentId: a.id });
    const { batchId } = (await promote(sub.id)).json() as Promoted;
    expect((await kids(a.id)).length).toBe(0);
    expect(await names()).toEqual(["A", "S", "B"]);
    const undone = await undo(batchId);
    expect(undone.statusCode).toBe(200);
    expect(await names()).toEqual(["A", "B"]);
    expect(await get(sub.id)).toMatchObject({ parentId: a.id, orderIndex: 0 });
    expect((await top()).map((t) => t.orderIndex)).toEqual([0, 1]);
    // Undoing the undo (redo) promotes it again.
    const redo = await undo((undone.json() as { batchId: string }).batchId);
    expect(redo.statusCode).toBe(200);
    expect(await names()).toEqual(["A", "S", "B"]);
    expect(await get(sub.id)).toMatchObject({ parentId: null });
  });

  it("refuses to promote a top-level task", async () => {
    const t = await mk({ title: "Top" });
    const res = await promote(t.id);
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toBe("Only a sub-task can be promoted");
  });

  it("promotes a sub-task shared with linked tasks, taking its mirrors out of the other lists; undo puts them back", async () => {
    const topTask = await mk({ title: "Top" });
    const a = await mk({ title: "A", parentId: topTask.id });
    await mk({ title: "B", parentId: topTask.id });
    const other = await mk({ title: "Other" });
    const third = await mk({ title: "Third" });
    for (const target of [other, third]) {
      expect((await req("POST", `/api/tasks/${topTask.id}/link-subtasks`, { targetId: target.id })).statusCode).toBe(200);
    }
    const mirrorIds = async (head: number) =>
      (await ctx.db.unsafe("SELECT id FROM tasks WHERE twin_id = $1 ORDER BY id", [head])).map((r) => r.id as number);
    expect(await mirrorIds(a.id)).toHaveLength(2);

    const res = await promote(a.id);
    expect(res.statusCode).toBe(200);
    const { task, batchId } = res.json() as Promoted;
    expect(task).toMatchObject({ id: a.id, parentId: null, linkRootId: null });
    expect(await names()).toEqual(["Top", "A", "Other", "Third"]);
    // Every card of the group keeps only B, at the top of its list.
    for (const card of [topTask, other, third]) expect((await kids(card.id)).map((k) => [k.title, k.orderIndex])).toEqual([["B", 0]]);
    expect(await mirrorIds(a.id)).toEqual([]);
    // The group itself stays linked.
    expect((await get(other.id)).linkRootId).toBe(topTask.id);

    expect((await undo(batchId)).statusCode).toBe(200);
    for (const card of [topTask, other, third]) expect((await kids(card.id)).map((k) => k.title)).toEqual(["A", "B"]);
    expect(await mirrorIds(a.id)).toHaveLength(2);
  });

  it("promotes a member's mirror of a shared sub-task: the root's copy goes with the others", async () => {
    const topTask = await mk({ title: "Top" });
    const a = await mk({ title: "A", parentId: topTask.id });
    const other = await mk({ title: "Other" });
    expect((await req("POST", `/api/tasks/${topTask.id}/link-subtasks`, { targetId: other.id })).statusCode).toBe(200);
    const mirrorId = (await value(ctx.db.unsafe("SELECT id FROM tasks WHERE twin_id = $1", [a.id]))) as number;
    const res = await promote(mirrorId);
    expect(res.statusCode).toBe(200);
    expect(await names()).toEqual(["Top", "Other", "A"]);
    expect(await kids(topTask.id)).toEqual([]);
    expect(await kids(other.id)).toEqual([]);
    expect(await value(ctx.db.unsafe("SELECT twin_id FROM tasks WHERE id = $1", [mirrorId]))).toBeNull();
  });

  it("needs editor access", async () => {
    const t = await mk({ title: "P" });
    const sub = await mk({ title: "S", parentId: t.id });
    expect((await promote(sub.id, viewer.cookie)).statusCode).toBe(403);
    expect((await promote(sub.id, outsider.cookie)).statusCode).toBe(404);
    expect((await promote(99999)).statusCode).toBe(404);
    expect((await promote(sub.id)).statusCode).toBe(200);
  });
});
