import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, ProjectDetailDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, createOutsider, createUser, setup, value, type TestContext } from "./helpers.js";

type User = { cookie: string; id: number };
type Dup = { task: TaskDTO; batchId: string };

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
  phaseId = (await phases(pid)).phases[0]!.id;
});
afterEach(async () => {
  await ctx.app.close();
});

const phases = async (projectId: number, cookie = ctx.admin) =>
  (await as(ctx, cookie, { method: "GET", url: `/api/projects/${projectId}/phases` })).json() as PhaseListDTO;
async function mk(extra: Record<string, unknown> = {}, projectId = pid, phase = phaseId, cookie = ctx.admin): Promise<TaskDTO> {
  const res = await as(ctx, cookie, {
    method: "POST",
    url: `/api/projects/${projectId}/tasks`,
    payload: { phaseId: phase, title: "T", ...extra },
  });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as { task: TaskDTO }).task;
}
const dup = (id: number, cookie = ctx.admin) => as(ctx, cookie, { method: "POST", url: `/api/tasks/${id}/duplicate` });
const undo = (batchId: string, cookie = ctx.admin) => as(ctx, cookie, { method: "POST", url: `/api/audit/batches/${batchId}/undo` });
const titles = async (parentId: number | null = null, projectId = pid, cookie = ctx.admin) =>
  (await phases(projectId, cookie)).tasks
    .filter((t) => t.parentId === parentId)
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .map((t) => t.title);
const patch = (id: number, payload: object) => as(ctx, ctx.admin, { method: "PATCH", url: `/api/tasks/${id}`, payload });

describe("POST /api/tasks/:id/duplicate", () => {
  it("copies fields and tags, resets status, and names it (copy)", async () => {
    const tag = (await as(ctx, ctx.admin, { method: "POST", url: "/api/tags", payload: { name: "bug", color: "#112233" } })).json() as { id: number };
    const t = await mk({ title: "Write spec", description: "details", ownerId: editor.id, reminderAt: "2030-01-12T09:30" });
    await patch(t.id, { isPinned: true });
    await as(ctx, ctx.admin, { method: "PUT", url: `/api/tasks/${t.id}/tags`, payload: { tagIds: [tag.id] } });
    await patch(t.id, { status: "done" });
    const res = await dup(t.id);
    expect(res.statusCode).toBe(201);
    const { task, batchId } = res.json() as Dup;
    expect(batchId).toBeTruthy();
    expect(task.id).not.toBe(t.id);
    expect(task).toMatchObject({
      title: "Write spec (copy)",
      description: "details",
      ownerId: editor.id,
      reminderAt: "2030-01-12T09:30",
      // Completing the task unpinned it, so there is no pin to copy.
      isPinned: false,
      status: "todo",
      completedAt: null,
      phaseId,
      parentId: null,
      tagIds: [tag.id],
    });
    // The original is untouched.
    const orig = (await phases(pid)).tasks.find((x) => x.id === t.id)!;
    expect(orig).toMatchObject({ title: "Write spec", status: "done" });
  });

  it("copies the pin of an open task", async () => {
    const t = await mk({ title: "Pinned" });
    await patch(t.id, { isPinned: true });
    expect(((await dup(t.id)).json() as Dup).task.isPinned).toBe(true);
  });

  it("copies sub-tasks with their parent link, reset to To do", async () => {
    const t = await mk({ title: "Parent" });
    const a = await mk({ title: "A", parentId: t.id });
    await mk({ title: "B", parentId: t.id });
    await patch(a.id, { status: "done" });
    const { task } = (await dup(t.id)).json() as Dup;
    const kids = (await phases(pid)).tasks.filter((x) => x.parentId === task.id).sort((x, y) => x.orderIndex - y.orderIndex);
    expect(kids.map((k) => [k.title, k.status, k.completedAt, k.phaseId])).toEqual([["A", "todo", null, phaseId], ["B", "todo", null, phaseId]]);
    expect((await titles(t.id)).sort()).toEqual(["A", "B"]);
  });

  it("places the copy directly after the original", async () => {
    const a = await mk({ title: "A" });
    await mk({ title: "B" });
    await mk({ title: "C" });
    await dup(a.id);
    expect(await titles()).toEqual(["A", "A (copy)", "B", "C"]);
    const list = (await phases(pid)).tasks.filter((t) => t.parentId === null).map((t) => t.orderIndex).sort();
    expect(list).toEqual([0, 1, 2, 3]);
  });

  it("truncates a long title to fit", async () => {
    const t = await mk({ title: "x".repeat(300) });
    const { task } = (await dup(t.id)).json() as Dup;
    expect(task.title).toHaveLength(300);
    expect(task.title.endsWith(" (copy)")).toBe(true);
  });

  it("duplicates a sub-task after the original under the same parent", async () => {
    const p = await mk({ title: "P" });
    const a = await mk({ title: "A", parentId: p.id });
    await mk({ title: "B", parentId: p.id });
    const { task } = (await dup(a.id)).json() as Dup;
    expect(task.parentId).toBe(p.id);
    expect(await titles(p.id)).toEqual(["A", "A (copy)", "B"]);
  });

  it("rejects viewers and outsiders", async () => {
    const t = await mk();
    expect((await dup(t.id, viewer.cookie)).statusCode).toBe(403);
    expect((await dup(t.id, outsider.cookie)).statusCode).toBe(404);
    expect((await dup(t.id, editor.cookie)).statusCode).toBe(201);
    expect((await dup(99999)).statusCode).toBe(404);
  });

  it("works in the personal project, hidden from everybody else", async () => {
    const board = (await as(ctx, editor.cookie, { method: "GET", url: "/api/personal-project" })).json() as ProjectDetailDTO;
    const bid = board.project.id;
    const bp = (await phases(bid, editor.cookie)).phases[0]!.id;
    const t = await mk({ title: "Mine" }, bid, bp, editor.cookie);
    await mk({ title: "Sub", parentId: t.id }, bid, bp, editor.cookie);
    expect((await dup(t.id, ctx.admin)).statusCode).toBe(404);
    expect((await dup(t.id, outsider.cookie)).statusCode).toBe(404);
    const res = await dup(t.id, editor.cookie);
    expect(res.statusCode).toBe(201);
    expect(await titles(null, bid, editor.cookie)).toEqual(["Mine", "Mine (copy)"]);
    expect((await phases(bid, editor.cookie)).tasks.filter((x) => x.projectId === bid)).toHaveLength(4);
  });

  it("arms the copy's reminder afresh and leaves the phase dates alone", async () => {
    const t = await mk({ reminderAt: "2030-01-12T09:00" });
    await ctx.db.unsafe("UPDATE tasks SET reminder_sent_for = reminder_at WHERE id = $1", [t.id]);
    const before = (await phases(pid)).phases[0]!;
    const { task } = (await dup(t.id)).json() as Dup;
    expect(await value(ctx.db.unsafe("SELECT reminder_sent_for FROM tasks WHERE id = $1", [task.id]))).toBeNull();
    expect((await phases(pid)).phases[0]).toMatchObject({ startDate: before.startDate, endDate: before.endDate });
  });

  it("one undo removes the copy, its sub-tasks and tags, and restores order", async () => {
    const tag = (await as(ctx, ctx.admin, { method: "POST", url: "/api/tags", payload: { name: "t", color: "#112233" } })).json() as { id: number };
    const a = await mk({ title: "A" });
    await mk({ title: "B" });
    await mk({ title: "S1", parentId: a.id });
    await mk({ title: "S2", parentId: a.id });
    await as(ctx, ctx.admin, { method: "PUT", url: `/api/tasks/${a.id}/tags`, payload: { tagIds: [tag.id] } });
    const { batchId } = (await dup(a.id)).json() as Dup;
    expect((await phases(pid)).tasks).toHaveLength(7);
    expect(await value(ctx.db.unsafe("SELECT COUNT(*) FROM audit_log WHERE batch_id = $1", [batchId]))).toBe(5);
    const res = await undo(batchId);
    expect(res.statusCode).toBe(200);
    const after = (await phases(pid)).tasks;
    expect(after).toHaveLength(4);
    expect(await titles()).toEqual(["A", "B"]);
    expect(after.filter((t) => t.parentId === null).map((t) => t.orderIndex).sort()).toEqual([0, 1]);
    expect(await value(ctx.db.unsafe("SELECT COUNT(*) FROM task_tags"))).toBe(1);
    // Undoing the undo (redo) brings the copy back with its tags.
    const redo = await undo((res.json() as { batchId: string }).batchId);
    expect(redo.statusCode).toBe(200);
    expect((await phases(pid)).tasks).toHaveLength(7);
  });
});
