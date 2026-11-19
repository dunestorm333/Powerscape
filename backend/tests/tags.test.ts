import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, PinnedTaskDTO, TagDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, createOutsider, createUser, setup, type TestContext } from "./helpers.js";

let ctx: TestContext;
let pid: number;
let phaseId: number;
let editor: { cookie: string; id: number };
let viewer: { cookie: string; id: number };
let outsider: { cookie: string; id: number };
/** In the workspace but on no project. */
let member: { cookie: string; id: number };

beforeEach(async () => {
  ctx = await setup();
  editor = await createUser(ctx, "editor@example.com");
  viewer = await createUser(ctx, "viewer@example.com");
  outsider = await createOutsider(ctx, "outsider@example.com");
  member = await createUser(ctx, "member@example.com");
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  for (const [u, role] of [[editor, "editor"], [viewer, "viewer"]] as const) {
    const res = await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: u.id, role } });
    expect(res.statusCode).toBe(200);
  }
  phaseId = ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}/phases` })).json() as PhaseListDTO).phases[0]!.id;
});
afterEach(async () => {
  await ctx.app.close();
});

const mkTag = async (cookie: string, name: string, color = "#6366f1") =>
  as(ctx, cookie, { method: "POST", url: "/api/tags", payload: { name, color } });
const tagOf = async (cookie: string, name: string) => (await mkTag(cookie, name)).json() as TagDTO;
async function mkTask(extra: Record<string, unknown> = {}): Promise<TaskDTO> {
  const res = await as(ctx, ctx.admin, {
    method: "POST",
    url: `/api/projects/${pid}/tasks`,
    payload: { phaseId, title: "T", ...extra },
  });
  return (res.json() as { task: TaskDTO }).task;
}
const setTags = (taskId: number, tagIds: number[], cookie = ctx.admin) =>
  as(ctx, cookie, { method: "PUT", url: `/api/tasks/${taskId}/tags`, payload: { tagIds } });
const getTask = async (id: number) => (await as(ctx, ctx.admin, { method: "GET", url: `/api/tasks/${id}` })).json() as TaskDTO;

describe("tags", () => {
  it("creates, lists sorted by name, and rejects duplicates case-insensitively", async () => {
    const b = await mkTag(editor.cookie, "bug");
    expect(b.statusCode).toBe(201);
    expect(b.json()).toMatchObject({ name: "bug", color: "#6366f1" });
    await mkTag(viewer.cookie, "Alpha");
    expect((await mkTag(member.cookie, "BUG")).statusCode).toBe(409);
    const list = await as(ctx, member.cookie, { method: "GET", url: "/api/tags" });
    expect((list.json() as TagDTO[]).map((t) => t.name)).toEqual(["Alpha", "bug"]);
    expect((await mkTag(ctx.admin, "x", "red")).statusCode).toBe(400);
  });

  it("lets only the creator or an admin rename and recolour", async () => {
    const tag = await tagOf(editor.cookie, "bug");
    const patch = (cookie: string, payload: object) => as(ctx, cookie, { method: "PATCH", url: `/api/tags/${tag.id}`, payload });
    expect((await patch(viewer.cookie, { name: "nope" })).statusCode).toBe(403);
    const renamed = await patch(editor.cookie, { name: "defect", color: "#112233" });
    expect(renamed.json()).toMatchObject({ name: "defect", color: "#112233" });
    expect((await patch(ctx.admin, { color: "#ffffff" })).json()).toMatchObject({ color: "#ffffff" });
    await tagOf(ctx.admin, "other");
    expect((await patch(editor.cookie, { name: "OTHER" })).statusCode).toBe(409);
    // Renaming to its own name in a different case is fine.
    expect((await patch(editor.cookie, { name: "DEFECT" })).statusCode).toBe(200);
    expect((await patch(editor.cookie, {})).statusCode).toBe(400);
    expect((await as(ctx, ctx.admin, { method: "PATCH", url: "/api/tags/9999", payload: { name: "z" } })).statusCode).toBe(404);
  });

  it("lets only the creator or an admin delete, and deleting removes it from tasks", async () => {
    const tag = await tagOf(editor.cookie, "bug");
    const keep = await tagOf(editor.cookie, "keep");
    const task = await mkTask();
    await setTags(task.id, [tag.id, keep.id]);
    const del = (cookie: string) => as(ctx, cookie, { method: "DELETE", url: `/api/tags/${tag.id}` });
    expect((await del(viewer.cookie)).statusCode).toBe(403);
    expect((await del(editor.cookie)).statusCode).toBe(204);
    expect((await getTask(task.id)).tagIds).toEqual([keep.id]);
    expect((await del(editor.cookie)).statusCode).toBe(404);
    expect((await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tags/${keep.id}` })).statusCode).toBe(204);
    expect((await getTask(task.id)).tagIds).toEqual([]);
  });
});

describe("task tags", () => {
  it("assigns, replaces and clears a task's tags", async () => {
    const a = await tagOf(ctx.admin, "a");
    const b = await tagOf(ctx.admin, "b");
    const task = await mkTask();
    expect(task.tagIds).toEqual([]);
    const set = await setTags(task.id, [b.id, a.id, a.id], editor.cookie);
    expect(set.statusCode).toBe(200);
    expect((set.json() as TaskDTO).tagIds).toEqual([a.id, b.id]);
    expect((await setTags(task.id, [b.id])).json()).toMatchObject({ id: task.id, tagIds: [b.id] });
    expect((await getTask(task.id)).tagIds).toEqual([b.id]);
    expect((await setTags(task.id, [])).json()).toMatchObject({ tagIds: [] });
    expect((await getTask(task.id)).tagIds).toEqual([]);
  });

  it("rejects viewers, outsiders and unknown tags", async () => {
    const a = await tagOf(ctx.admin, "a");
    const task = await mkTask();
    expect((await setTags(task.id, [a.id], viewer.cookie)).statusCode).toBe(403);
    expect((await setTags(task.id, [a.id], outsider.cookie)).statusCode).toBe(404);
    expect((await setTags(task.id, [a.id + 100])).statusCode).toBe(400);
    expect((await setTags(task.id, [a.id, a.id + 100])).statusCode).toBe(400);
    expect((await getTask(task.id)).tagIds).toEqual([]);
    expect((await setTags(99999, [a.id])).statusCode).toBe(404);
  });

  it("puts tagIds on the phase list, task list, project tasks and the pinned list", async () => {
    const a = await tagOf(ctx.admin, "a");
    const task = await mkTask();
    await as(ctx, ctx.admin, { method: "PATCH", url: `/api/tasks/${task.id}`, payload: { isPinned: true } });
    const plain = await mkTask();
    await setTags(task.id, [a.id]);
    const phases = (await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}/phases` })).json() as PhaseListDTO;
    expect(phases.tasks.find((t) => t.id === task.id)!.tagIds).toEqual([a.id]);
    expect(phases.tasks.find((t) => t.id === plain.id)!.tagIds).toEqual([]);
    const project = (await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}/tasks` })).json() as TaskDTO[];
    expect(project.find((t) => t.id === task.id)!.tagIds).toEqual([a.id]);
    const all = (await as(ctx, ctx.admin, { method: "GET", url: "/api/tasks" })).json() as TaskDTO[];
    expect(all.find((t) => t.id === task.id)!.tagIds).toEqual([a.id]);
    const pinned = (await as(ctx, ctx.admin, { method: "GET", url: "/api/tasks/pinned" })).json() as PinnedTaskDTO[];
    expect(pinned.find((t) => t.id === task.id)!.tagIds).toEqual([a.id]);
  });

  it("undoes and redoes a tag change", async () => {
    const a = await tagOf(ctx.admin, "a");
    const b = await tagOf(ctx.admin, "b");
    const task = await mkTask();
    await setTags(task.id, [a.id]);
    const change = (await setTags(task.id, [b.id])).json() as TaskDTO & { batchId: string };
    const undo = (batch: string, cookie = ctx.admin) =>
      as(ctx, cookie, { method: "POST", url: `/api/audit/batches/${batch}/undo` });
    expect((await undo(change.batchId, viewer.cookie)).statusCode).toBe(403);
    const undone = await undo(change.batchId);
    expect(undone.statusCode).toBe(200);
    expect((await getTask(task.id)).tagIds).toEqual([a.id]);
    // Undoing the undo is redo.
    expect((await undo((undone.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect((await getTask(task.id)).tagIds).toEqual([b.id]);
    // A no-op change records nothing.
    expect(((await setTags(task.id, [b.id])).json() as { batchId: string | null }).batchId).toBeNull();
  });

  it("refuses to undo once the tags changed again", async () => {
    const a = await tagOf(ctx.admin, "a");
    const b = await tagOf(ctx.admin, "b");
    const task = await mkTask();
    const first = (await setTags(task.id, [a.id])).json() as { batchId: string };
    await setTags(task.id, [b.id]);
    const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${first.batchId}/undo` });
    expect(undo.statusCode).toBe(409);
  });
});
