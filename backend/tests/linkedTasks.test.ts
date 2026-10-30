import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, ProjectDetailDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";

type User = { cookie: string; id: number };
type Res = { task: TaskDTO; batchId: string };

let ctx: TestContext;
let editor: User;
let viewer: User;
let pid: number;
let p1: number;
let p2: number;

beforeEach(async () => {
  ctx = await setup();
  editor = await createUser(ctx, "editor@example.com");
  viewer = await createUser(ctx, "viewer@example.com");
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-06-28");
  for (const [u, role] of [[editor, "editor"], [viewer, "viewer"]] as const) {
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: u.id, role } });
  }
  p1 = (await list(pid)).phases[0]!.id;
  p2 = await mkPhase(pid, "Second");
});
afterEach(async () => {
  await ctx.app.close();
});

const list = async (projectId: number, cookie = ctx.admin) =>
  (await as(ctx, cookie, { method: "GET", url: `/api/projects/${projectId}/phases` })).json() as PhaseListDTO;
const find = async (id: number, projectId = pid, cookie = ctx.admin) => (await list(projectId, cookie)).tasks.find((t) => t.id === id)!;
const subsOf = async (card: TaskDTO, projectId = pid) => {
  const fresh = await find(card.id, projectId);
  return (await list(projectId)).tasks.filter((t) => t.parentId === fresh.subtaskHolderId).sort((a, b) => a.orderIndex - b.orderIndex);
};
async function mkPhase(projectId: number, name: string): Promise<number> {
  const res = await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${projectId}/phases`, payload: { name } });
  return (res.json() as { id: number }).id;
}
async function mk(extra: Record<string, unknown> = {}, phase = p1, projectId = pid, cookie = ctx.admin): Promise<TaskDTO> {
  const res = await as(ctx, cookie, {
    method: "POST",
    url: `/api/projects/${projectId}/tasks`,
    payload: { phaseId: phase, title: "T", startDate: "2030-01-08", dueDate: "2030-01-12", ...extra },
  });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as { task: TaskDTO }).task;
}
const link = (id: number, payload: object = {}, cookie = ctx.admin) =>
  as(ctx, cookie, { method: "POST", url: `/api/tasks/${id}/linked-duplicate`, payload });
async function mkLink(id: number, phaseId?: number): Promise<Res> {
  const res = await link(id, phaseId ? { phaseId } : {});
  if (res.statusCode !== 201) throw new Error(res.body);
  return res.json() as Res;
}
const unlink = (id: number, cookie = ctx.admin) => as(ctx, cookie, { method: "POST", url: `/api/tasks/${id}/unlink` });
const undo = (batchId: string, cookie = ctx.admin) => as(ctx, cookie, { method: "POST", url: `/api/audit/batches/${batchId}/undo` });
const patch = (id: number, payload: object) => as(ctx, ctx.admin, { method: "PATCH", url: `/api/tasks/${id}`, payload });
const del = (id: number) => as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${id}` });
const sub = (parentId: number, title = "S", extra: Record<string, unknown> = {}) => mk({ parentId, title, ...extra }, p1);
const groupCount = () => ctx.db.prepare("SELECT COUNT(*) FROM task_link_groups").pluck().get() as number;

describe("POST /api/tasks/:id/linked-duplicate", () => {
  it("creates a linked card right after the original, sharing nothing but the group", async () => {
    const a = await mk({ title: "A" });
    const b = await mk({ title: "B" });
    const { task: a2 } = await mkLink(a.id);
    expect(a2.title).toBe("A (copy)");
    expect(a2.status).toBe("todo");
    expect(a2.orderIndex).toBe(1);
    expect((await find(b.id)).orderIndex).toBe(2);
    const a1 = await find(a.id);
    expect(a1.linkGroupId).not.toBeNull();
    expect(a2.linkGroupId).toBe(a1.linkGroupId);
    expect(a1.linkedTaskIds).toEqual([a2.id]);
    expect(a2.linkedTaskIds).toEqual([a.id]);
    expect(a1.subtaskHolderId).toBe(a.id);
    expect(a2.subtaskHolderId).toBe(a.id);
    expect((await find(b.id)).linkedTaskIds).toEqual([]);
    expect((await find(b.id)).subtaskHolderId).toBe(b.id);
  });

  it("shares sub-tasks, seen from both cards, and counts them once", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id, "S1");
    await sub(a.id, "S2");
    const { task: a2 } = await mkLink(a.id);
    expect((await subsOf(a)).map((t) => t.title)).toEqual(["S1", "S2"]);
    expect((await subsOf(a2)).map((t) => t.id)).toEqual((await subsOf(a)).map((t) => t.id));
    const before = (await list(pid)).tasks.filter((t) => t.parentId !== null).length;
    expect(before).toBe(2);
    // The link added no rows; progress counts each (card, shared sub-task) pair.
    const phase = (await list(pid)).phases.find((p) => p.id === p1)!;
    expect(phase.progress.total).toBe(6); // two cards + two sub-tasks x two cards
    expect(s.parentId).toBe(a.id);
  });

  it("keeps status, owner, title and dates independent", async () => {
    const a = await mk({ title: "A" });
    const { task: a2 } = await mkLink(a.id);
    await patch(a2.id, { title: "Other", status: "in_progress", ownerId: viewer.id === 0 ? 1 : editor.id, startDate: "2030-02-01", dueDate: "2030-02-05" });
    const x = await find(a.id);
    const y = await find(a2.id);
    expect(x.title).toBe("A");
    expect(x.status).toBe("todo");
    expect(x.startDate).toBe("2030-01-08");
    expect(y.status).toBe("in_progress");
    expect(y.ownerId).toBe(editor.id);
    expect(y.startDate).toBe("2030-02-01");
    expect(y.linkGroupId).toBe(x.linkGroupId);
  });

  it("syncs tags both ways, in one batch", async () => {
    const tag = (await as(ctx, ctx.admin, { method: "POST", url: "/api/tags", payload: { name: "x", color: "#ff0000" } })).json() as { id: number };
    const a = await mk({ title: "A" });
    const { task: a2 } = await mkLink(a.id);
    const res = await as(ctx, ctx.admin, { method: "PUT", url: `/api/tasks/${a2.id}/tags`, payload: { tagIds: [tag.id] } });
    const { batchId } = res.json() as { batchId: string };
    expect((await find(a.id)).tagIds).toEqual([tag.id]);
    expect((await find(a2.id)).tagIds).toEqual([tag.id]);
    await as(ctx, ctx.admin, { method: "PUT", url: `/api/tasks/${a.id}/tags`, payload: { tagIds: [] } });
    expect((await find(a2.id)).tagIds).toEqual([]);
    // Undo the first change is rejected (tags changed since); undo of the latest works.
    expect((await undo(batchId)).statusCode).toBe(409);
  });

  it("copies the tag set when linking", async () => {
    const tag = (await as(ctx, ctx.admin, { method: "POST", url: "/api/tags", payload: { name: "y", color: "#00ff00" } })).json() as { id: number };
    const a = await mk({ title: "A" });
    await as(ctx, ctx.admin, { method: "PUT", url: `/api/tasks/${a.id}/tags`, payload: { tagIds: [tag.id] } });
    const { task: a2 } = await mkLink(a.id);
    expect(a2.tagIds).toEqual([tag.id]);
  });

  it("adds, edits and deletes a shared sub-task from either card", async () => {
    const a = await mk({ title: "A" });
    const { task: a2 } = await mkLink(a.id);
    // Creating under the non-holder puts the sub-task under the holder.
    const s = await sub(a2.id, "From copy");
    expect(s.parentId).toBe(a.id);
    expect((await subsOf(a)).map((t) => t.title)).toEqual(["From copy"]);
    expect((await subsOf(a2)).map((t) => t.title)).toEqual(["From copy"]);
    await patch(s.id, { status: "done", title: "Edited" });
    expect((await subsOf(a2))[0]).toMatchObject({ title: "Edited", status: "done" });
    expect((await del(s.id)).statusCode).toBe(200);
    expect(await subsOf(a)).toEqual([]);
    expect(await subsOf(a2)).toEqual([]);
  });

  it("links across phases (end of the target phase) and keeps the sub-tasks shared", async () => {
    const a = await mk({ title: "A" });
    await sub(a.id);
    await mk({ title: "In second" }, p2);
    const { task: a2 } = await mkLink(a.id, p2);
    expect(a2.phaseId).toBe(p2);
    expect(a2.orderIndex).toBe(1);
    expect((await subsOf(a2)).length).toBe(1);
    expect((await subsOf(a2))[0]!.phaseId).toBe(p1); // sub-tasks stay in the holder's phase
    // New sub-task from the card in the other phase lands under the holder in its phase.
    const s = await sub(a2.id, "More");
    expect(s.phaseId).toBe(p1);
    expect(s.parentId).toBe(a.id);
  });

  it("shifts dates that fall outside a populated target phase, keeping the duration", async () => {
    const a = await mk({ title: "A", startDate: "2030-01-08", dueDate: "2030-01-12" });
    await mk({ title: "Late", startDate: "2030-03-04", dueDate: "2030-03-08" }, p2);
    const { task: a2 } = await mkLink(a.id, p2);
    expect(a2.startDate).toBe("2030-03-04");
    expect(a2.dueDate).toBe("2030-03-08");
  });

  it("keeps the link when a card moves to another phase of its project", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: a2 } = await mkLink(a.id);
    await patch(a2.id, { phaseId: p2 });
    expect((await find(a2.id)).linkGroupId).not.toBeNull();
    expect((await subsOf(a2)).map((t) => t.id)).toEqual([s.id]);
    // Moving the holder carries the shared sub-tasks along.
    await patch(a.id, { phaseId: p2 });
    expect((await find(s.id)).phaseId).toBe(p2);
    expect((await subsOf(a2)).map((t) => t.id)).toEqual([s.id]);
  });

  it("rejects sub-tasks, other projects and viewers", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    expect((await link(s.id)).statusCode).toBe(400);
    const other = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-06-28");
    const otherPhase = (await list(other)).phases[0]!.id;
    expect((await link(a.id, { phaseId: otherPhase })).statusCode).toBe(400);
    expect((await link(a.id, {}, viewer.cookie)).statusCode).toBe(403);
    expect((await link(a.id, { phaseId: 99999 })).statusCode).toBe(404);
    expect(groupCount()).toBe(0);
  });

  it("builds a group of three with symmetric linkedTaskIds", async () => {
    const a = await mk({ title: "A" });
    const { task: b } = await mkLink(a.id);
    const { task: c } = await mkLink(b.id);
    const ids = [a.id, b.id, c.id];
    for (const id of ids) {
      const t = await find(id);
      expect(t.linkedTaskIds).toEqual(ids.filter((x) => x !== id));
      expect(t.subtaskHolderId).toBe(a.id);
    }
    expect(groupCount()).toBe(1);
  });

  it("undoes a linked duplicate, and a second undo is 409", async () => {
    const a = await mk({ title: "A" });
    await sub(a.id);
    const { task: a2, batchId } = await mkLink(a.id);
    const res = await undo(batchId);
    expect(res.statusCode).toBe(200);
    expect((await list(pid)).tasks.find((t) => t.id === a2.id)).toBeUndefined();
    const restored = await find(a.id);
    expect(restored.linkGroupId).toBeNull();
    expect(restored.linkedTaskIds).toEqual([]);
    expect(groupCount()).toBe(0);
    expect((await undo(batchId)).statusCode).toBe(409);
    // Redo (undo of the undo) brings the link back.
    const redo = await undo((res.json() as { batchId: string }).batchId);
    expect(redo.statusCode).toBe(200);
    expect((await find(a.id)).linkedTaskIds.length).toBe(1);
    expect(groupCount()).toBe(1);
  });
});

describe("POST /api/tasks/:id/unlink", () => {
  it("gives a non-holder its own copies of the sub-tasks and dissolves a pair", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id, "S", { status: "done" });
    const { task: a2 } = await mkLink(a.id);
    const res = await unlink(a2.id);
    expect(res.statusCode).toBe(200);
    const mine = await subsOf(await find(a2.id));
    expect(mine.length).toBe(1);
    expect(mine[0]!.id).not.toBe(s.id);
    // The leaving card's own status (To do), not the holder's Done.
    expect(mine[0]).toMatchObject({ title: "S", status: "todo", parentId: a2.id });
    expect((await find(a.id)).linkGroupId).toBeNull();
    expect((await find(a.id)).linkedTaskIds).toEqual([]);
    expect((await subsOf(await find(a.id))).map((t) => t.id)).toEqual([s.id]);
    expect(groupCount()).toBe(0);
  });

  it("unlinking the holder hands the original rows to another member", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id, "S");
    const { task: b } = await mkLink(a.id, p2);
    const { task: c } = await mkLink(a.id);
    await unlink(a.id);
    const a1 = await find(a.id);
    expect(a1.linkGroupId).toBeNull();
    const mine = await subsOf(a1);
    expect(mine.length).toBe(1);
    expect(mine[0]!.id).not.toBe(s.id);
    const bb = await find(b.id);
    expect(bb.linkedTaskIds).toEqual([c.id]);
    expect(bb.subtaskHolderId).toBe(b.id);
    const orig = await find(s.id);
    expect(orig.parentId).toBe(b.id);
    expect(orig.phaseId).toBe(bb.phaseId);
    expect(orig.startDate).toBe(bb.startDate);
    expect((await subsOf(await find(c.id))).map((t) => t.id)).toEqual([s.id]);
  });

  it("is 400 for an unlinked card, 403 for viewers, and undoable (409 on re-undo)", async () => {
    const a = await mk({ title: "A" });
    expect((await unlink(a.id)).statusCode).toBe(400);
    const s = await sub(a.id);
    const { task: a2 } = await mkLink(a.id);
    expect((await unlink(a2.id, viewer.cookie)).statusCode).toBe(403);
    const { batchId } = (await unlink(a.id)).json() as { batchId: string };
    expect((await undo(batchId)).statusCode).toBe(200);
    const a1 = await find(a.id);
    expect(a1.linkedTaskIds).toEqual([a2.id]);
    expect(a1.subtaskHolderId).toBe(a.id);
    expect((await subsOf(a1)).map((t) => t.id)).toEqual([s.id]);
    expect((await list(pid)).tasks.filter((t) => t.parentId !== null).length).toBe(1);
    expect(groupCount()).toBe(1);
    expect((await undo(batchId)).statusCode).toBe(409);
  });
});

describe("deleting linked cards", () => {
  it("deleting the holder keeps the sub-tasks with the survivor and dissolves the pair", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id, p2);
    expect((await del(a.id)).statusCode).toBe(200);
    const survivor = await find(b.id);
    expect(survivor.linkGroupId).toBeNull();
    expect(survivor.subtaskHolderId).toBe(b.id);
    const kept = await find(s.id);
    expect(kept.parentId).toBe(b.id);
    expect(kept.phaseId).toBe(p2);
    expect(groupCount()).toBe(0);
  });

  it("deleting a non-holder leaves the other card and its sub-tasks intact", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id);
    await del(b.id);
    expect((await find(a.id)).linkGroupId).toBeNull();
    expect((await find(s.id)).parentId).toBe(a.id);
    expect(groupCount()).toBe(0);
  });

  it("in a group of three, deleting the holder keeps the other two linked", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id);
    const { task: c } = await mkLink(a.id);
    await del(a.id);
    const bb = await find(b.id);
    expect(bb.linkedTaskIds).toEqual([c.id]);
    expect(bb.subtaskHolderId).toBe(b.id);
    expect((await find(s.id)).parentId).toBe(b.id);
    expect((await find(c.id)).subtaskHolderId).toBe(b.id);
    expect(groupCount()).toBe(1);
  });

  it("undoes deleting the holder (and 409 on re-undo)", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id, p2);
    const { batchId } = (await del(a.id)).json() as { batchId: string };
    expect((await undo(batchId)).statusCode).toBe(200);
    const a1 = await find(a.id);
    expect(a1.linkedTaskIds).toEqual([b.id]);
    expect(a1.subtaskHolderId).toBe(a.id);
    expect((await find(s.id)).parentId).toBe(a.id);
    expect((await find(b.id)).subtaskHolderId).toBe(a.id);
    expect(groupCount()).toBe(1);
    expect((await undo(batchId)).statusCode).toBe(409);
  });
});

describe("duplicate, moves and scheduling with linked cards", () => {
  it("plain duplicate of a linked card is independent with its own copies of the sub-tasks", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id, "S");
    const { task: b } = await mkLink(a.id);
    const res = await as(ctx, ctx.admin, { method: "POST", url: `/api/tasks/${b.id}/duplicate` });
    const copy = (res.json() as Res).task;
    expect(copy.linkGroupId).toBeNull();
    expect(copy.linkedTaskIds).toEqual([]);
    const mine = await subsOf(copy);
    expect(mine.length).toBe(1);
    expect(mine[0]!.id).not.toBe(s.id);
    expect(mine[0]!.parentId).toBe(copy.id);
    expect((await subsOf(a)).length).toBe(1);
  });

  it("moving a linked card to the board unlinks it first, leaving the rest untouched", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id);
    const { task: c } = await mkLink(a.id);
    const res = await as(ctx, ctx.admin, { method: "POST", url: `/api/tasks/${b.id}/move-to-board`, payload: {} });
    expect(res.statusCode).toBe(200);
    const moved = res.json() as TaskDTO & { batchId: string };
    expect(moved.linkGroupId).toBeNull();
    const board = (await as(ctx, ctx.admin, { method: "GET", url: "/api/personal-project" })).json() as ProjectDetailDTO;
    const boardSubs = (await list(board.project.id)).tasks.filter((t) => t.parentId === moved.id);
    expect(boardSubs.length).toBe(1);
    expect(boardSubs[0]!.id).not.toBe(s.id);
    const aa = await find(a.id);
    expect(aa.linkedTaskIds).toEqual([c.id]);
    expect((await subsOf(aa)).map((t) => t.id)).toEqual([s.id]);
    // Undo restores the link too.
    expect((await undo(moved.batchId)).statusCode).toBe(200);
    expect((await find(b.id)).linkGroupId).toBe(aa.linkGroupId);
    expect((await find(a.id)).linkedTaskIds.sort()).toEqual([b.id, c.id].sort());
  });

  it("moving a linked board card to the roadmap unlinks it first", async () => {
    const board = (await as(ctx, ctx.admin, { method: "GET", url: "/api/personal-project" })).json() as ProjectDetailDTO;
    const bp = (await list(board.project.id)).phases[0]!.id;
    const a = await mk({ title: "A" }, bp, board.project.id);
    const s = await mk({ title: "S", parentId: a.id }, bp, board.project.id);
    const { task: b } = await mkLink(a.id);
    const res = await as(ctx, ctx.admin, {
      method: "POST",
      url: `/api/tasks/${b.id}/move-to-roadmap`,
      payload: { projectId: pid, phaseId: p1, startDate: "2030-01-08", dueDate: "2030-01-12" },
    });
    expect(res.statusCode).toBe(200);
    const moved = res.json() as TaskDTO & { batchId: string };
    expect(moved.projectId).toBe(pid);
    expect(moved.linkGroupId).toBeNull();
    const kids = (await list(pid)).tasks.filter((t) => t.parentId === moved.id);
    expect(kids.length).toBe(1);
    const stay = (await list(board.project.id)).tasks.find((t) => t.id === a.id)!;
    expect(stay.linkGroupId).toBeNull();
    expect((await list(board.project.id)).tasks.find((t) => t.id === s.id)!.parentId).toBe(a.id);
    expect((await undo(moved.batchId)).statusCode).toBe(200);
  });

  it("auto-shift moves each shared sub-task row once, with its holder", async () => {
    const a = await mk({ title: "A" }, p2);
    const s = await mk({ parentId: a.id, title: "S" }, p2);
    await mkLink(a.id, p1);
    const dep = await as(ctx, ctx.admin, { method: "POST", url: `/api/phases/${p2}/dependencies`, payload: { predecessorId: p1 } });
    expect(dep.statusCode).toBe(201);
    const holder = await find(a.id);
    const kid = await find(s.id);
    expect(holder.startDate > "2030-01-12").toBe(true);
    expect(kid.startDate).toBe(holder.startDate);
    expect(kid.dueDate).toBe(holder.dueDate);
  });

  it("counts shared sub-tasks once per card in project progress", async () => {
    const a = await mk({ title: "A" });
    await sub(a.id);
    await mkLink(a.id);
    const all = await list(pid);
    expect(all.tasks.length).toBe(3);
    expect(all.progress.total).toBe(4);
  });
});

describe("personal board", () => {
  it("links inside the personal project; other users and admins can't reach it", async () => {
    const board = (await as(ctx, editor.cookie, { method: "GET", url: "/api/personal-project" })).json() as ProjectDetailDTO;
    const bp = (await list(board.project.id, editor.cookie)).phases[0]!.id;
    const a = await mk({ title: "Mine" }, bp, board.project.id, editor.cookie);
    const { task: b } = (await (async () => {
      const r = await link(a.id, {}, editor.cookie);
      expect(r.statusCode).toBe(201);
      return r.json() as Res;
    })());
    expect(b.linkedTaskIds).toEqual([a.id]);
    expect((await link(a.id, {}, ctx.admin)).statusCode).toBe(404);
    expect((await link(a.id, {}, viewer.cookie)).statusCode).toBe(404);
    expect((await unlink(a.id, ctx.admin)).statusCode).toBe(404);
    expect((await unlink(a.id, editor.cookie)).statusCode).toBe(200);
  });
});

describe("per-card status of shared sub-tasks", () => {
  const tick = (subId: number, forCardId: number | undefined, status: string, cookie = ctx.admin) =>
    as(ctx, cookie, { method: "PATCH", url: `/api/tasks/${subId}`, payload: forCardId === undefined ? { status } : { status, forCardId } });
  const statusOn = async (subId: number, cardId: number) => {
    const t = await find(subId);
    return t.cardStatuses.find((c) => c.taskId === cardId)?.status;
  };
  const progress = async (phaseId = p1) => (await list(pid)).phases.find((p) => p.id === phaseId)!.progress;

  it("exposes cardStatuses for shared sub-tasks only, holder first by id", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    expect((await find(s.id)).cardStatuses).toEqual([]);
    const { task: b } = await mkLink(a.id);
    const t = await find(s.id);
    expect(t.cardStatuses.map((c) => [c.taskId, c.status])).toEqual([[a.id, "todo"], [b.id, "todo"]]);
    expect((await find(a.id)).cardStatuses).toEqual([]);
  });

  it("ticking on one card leaves the other, and progress counts per card", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id);
    expect(await progress()).toMatchObject({ done: 0, total: 4 });
    const res = await tick(s.id, b.id, "done");
    expect(res.statusCode).toBe(200);
    expect(await statusOn(s.id, b.id)).toBe("done");
    expect(await statusOn(s.id, a.id)).toBe("todo");
    const row = await find(s.id);
    expect(row.status).toBe("todo"); // the holder's
    expect(row.cardStatuses.find((c) => c.taskId === b.id)!.completedAt).not.toBeNull();
    expect(await progress()).toMatchObject({ done: 1, total: 4 });
    // Without forCardId the holder's status changes (compatible default).
    await tick(s.id, undefined, "done");
    expect(await statusOn(s.id, a.id)).toBe("done");
    expect(await progress()).toMatchObject({ done: 2, total: 4 });
    // forCardId = holder is the same thing.
    await tick(s.id, a.id, "todo");
    expect(await statusOn(s.id, a.id)).toBe("todo");
    expect(await statusOn(s.id, b.id)).toBe("done");
  });

  it("shares titles but not status, and the project roll-up counts per card", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id, "S");
    const { task: b } = await mkLink(a.id);
    await tick(s.id, b.id, "done");
    const r = await patch(s.id, { title: "Renamed", forCardId: b.id });
    expect(r.statusCode).toBe(200);
    expect((await find(s.id)).title).toBe("Renamed");
    expect(await statusOn(s.id, b.id)).toBe("done");
    const projects = (await as(ctx, ctx.admin, { method: "GET", url: "/api/projects" })).json() as {
      projects: { id: number; progress: { done: number; total: number } }[];
    };
    expect(projects.projects.find((p) => p.id === pid)!.progress).toMatchObject({ done: 1, total: 4 });
  });

  it("a new shared sub-task starts To do on every card, whichever card adds it", async () => {
    const a = await mk({ title: "A" });
    const { task: b } = await mkLink(a.id);
    const { task: c } = await mkLink(a.id);
    const s = await sub(b.id, "From B");
    expect(s.parentId).toBe(a.id);
    const t = await find(s.id);
    expect(t.cardStatuses.map((x) => x.status)).toEqual(["todo", "todo", "todo"]);
    expect(t.cardStatuses.map((x) => x.taskId)).toEqual([a.id, b.id, c.id]);
  });

  it("a linked duplicate starts To do on the existing shared sub-tasks", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id, "S", { status: "done" });
    const { task: b } = await mkLink(a.id);
    expect(await statusOn(s.id, a.id)).toBe("done");
    expect(await statusOn(s.id, b.id)).toBe("todo");
  });

  it("unlinking and moving to the board copy the leaving card's own statuses", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id, "S");
    const { task: b } = await mkLink(a.id);
    await tick(s.id, b.id, "done");
    const res = await unlink(b.id);
    expect(res.statusCode).toBe(200);
    const mine = await subsOf(await find(b.id));
    expect(mine[0]!.status).toBe("done");
    expect(mine[0]!.cardStatuses).toEqual([]);
    expect((await find(s.id)).status).toBe("todo");
    expect((await find(s.id)).cardStatuses).toEqual([]);
    expect(ctx.db.prepare("SELECT COUNT(*) FROM subtask_card_status").pluck().get()).toBe(0);
    // Unlinking the holder keeps the holder's status for the copies and hands over the new holder's.
    const c = await mk({ title: "C" });
    const s2 = await sub(c.id, "S2");
    const { task: d } = await mkLink(c.id);
    await tick(s2.id, c.id, "done");
    await tick(s2.id, d.id, "todo");
    await unlink(c.id);
    expect((await subsOf(await find(c.id)))[0]!.status).toBe("done");
    expect((await subsOf(await find(d.id)))[0]!.status).toBe("todo");
  });

  it("moving a non-holder to the board keeps that card's statuses", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id);
    await tick(s.id, b.id, "done");
    const res = await as(ctx, ctx.admin, { method: "POST", url: `/api/tasks/${b.id}/move-to-board`, payload: {} });
    expect(res.statusCode).toBe(200);
    const kids = ctx.db.prepare("SELECT status FROM tasks WHERE parent_id = ?").pluck().all(b.id);
    expect(kids).toEqual(["done"]);
    expect(ctx.db.prepare("SELECT COUNT(*) FROM subtask_card_status").pluck().get()).toBe(0);
  });

  it("deleting the holder hands the shared sub-tasks over with the new holder's own statuses", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id);
    const { task: c } = await mkLink(a.id);
    await tick(s.id, a.id, "done");
    await tick(s.id, c.id, "done");
    const res = await del(a.id);
    expect(res.statusCode).toBe(200);
    const row = await find(s.id);
    expect(row.parentId).toBe(b.id);
    expect(row.status).toBe("todo"); // b's own
    expect(row.cardStatuses.map((x) => [x.taskId, x.status])).toEqual([[b.id, "todo"], [c.id, "done"]]);
    expect(ctx.db.prepare("SELECT COUNT(*) FROM subtask_card_status WHERE card_id = ?").pluck().get(b.id)).toBe(0);
    // Undo puts everything back.
    const batchId = (res.json() as { batchId: string }).batchId;
    expect((await undo(batchId)).statusCode).toBe(200);
    const back = await find(s.id);
    expect(back.parentId).toBe(a.id);
    expect(back.cardStatuses.map((x) => [x.taskId, x.status])).toEqual([[a.id, "done"], [b.id, "todo"], [c.id, "done"]]);
  });

  it("deleting a non-holder or a shared sub-task removes the per-card rows; undo restores them", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id);
    await tick(s.id, b.id, "done");
    const rows = () => ctx.db.prepare("SELECT COUNT(*) FROM subtask_card_status").pluck().get();
    const d1 = await del(s.id);
    expect(rows()).toBe(0);
    expect((await undo((d1.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(rows()).toBe(1);
    expect(await statusOn(s.id, b.id)).toBe("done");
    const d2 = await del(b.id);
    expect(rows()).toBe(0);
    expect((await undo((d2.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(await statusOn(s.id, b.id)).toBe("done");
  });

  it("undoes and redoes a per-card status change, and unlink / linked duplicate keep statuses consistent", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id);
    const batchId = ((await tick(s.id, b.id, "done")).json() as { batchId: string }).batchId;
    const u = await undo(batchId);
    expect(u.statusCode).toBe(200);
    expect(await statusOn(s.id, b.id)).toBe("todo");
    expect(await progress()).toMatchObject({ done: 0 });
    const redo = await undo((u.json() as { batchId: string }).batchId);
    expect(redo.statusCode).toBe(200);
    expect(await statusOn(s.id, b.id)).toBe("done");
    // Undo of an unlink restores the per-card status.
    const un = await unlink(b.id);
    expect((await undo((un.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(await statusOn(s.id, b.id)).toBe("done");
    // Undo of a linked duplicate removes its per-card rows.
    const dup = await mkLink(a.id);
    expect(ctx.db.prepare("SELECT COUNT(*) FROM subtask_card_status").pluck().get()).toBe(2);
    expect((await undo(dup.batchId)).statusCode).toBe(200);
    expect(ctx.db.prepare("SELECT COUNT(*) FROM subtask_card_status").pluck().get()).toBe(1);
  });

  it("refuses an undo when the status changed since", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id);
    const first = ((await tick(s.id, b.id, "done")).json() as { batchId: string }).batchId;
    await tick(s.id, b.id, "todo");
    expect((await undo(first)).statusCode).toBe(409);
  });

  it("gates a blocked phase per card", async () => {
    const a = await mk({ title: "A" }, p2);
    const s = await mk({ parentId: a.id, title: "S" }, p2);
    const { task: b } = await mkLink(a.id);
    const x = await mk({ title: "X" }, p1);
    await sub(x.id, "open");
    const dep = await as(ctx, ctx.admin, { method: "POST", url: `/api/phases/${p2}/dependencies`, payload: { predecessorId: p1 } });
    expect(dep.statusCode).toBe(201);
    expect((await tick(s.id, b.id, "done")).statusCode).toBe(409);
  });

  it("completing every card's shared sub-task is needed to finish the phase", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id);
    await patch(a.id, { status: "done" });
    await patch(b.id, { status: "done" });
    await tick(s.id, a.id, "done");
    const p = await progress();
    expect(p.done).toBe(3);
    expect(p.total).toBe(4);
    await tick(s.id, b.id, "done");
    expect((await progress()).done).toBe(4);
  });

  it("validates forCardId and permissions", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const solo = await mk({ title: "Solo" });
    const soloSub = await sub(solo.id);
    const { task: b } = await mkLink(a.id);
    const other = await mk({ title: "Other" });
    expect((await tick(s.id, other.id, "done")).statusCode).toBe(400); // not a member
    expect((await tick(soloSub.id, solo.id, "done")).statusCode).toBe(400); // not linked
    expect((await tick(a.id, a.id, "done")).statusCode).toBe(400); // not a sub-task
    expect((await patch(s.id, { forCardId: 0, status: "done" })).statusCode).toBe(400);
    expect((await patch(s.id, { forCardId: b.id, status: "done", extra: 1 })).statusCode).toBe(200);
    expect((await tick(s.id, b.id, "done", viewer.cookie)).statusCode).toBe(403);
  });
});

describe("linked cards count in the phase of the card they belong to", () => {
  const tick = (subId: number, forCardId: number, status: string) => patch(subId, { status, forCardId });
  const prog = async (phaseId: number) => (await list(pid)).phases.find((p) => p.id === phaseId)!.progress;

  /** Original A (3 shared sub-tasks) and its linked duplicate B, optionally in another phase. */
  async function pair(dupPhase?: number) {
    const a = await mk({ title: "A" });
    const subs = [await sub(a.id, "S1"), await sub(a.id, "S2"), await sub(a.id, "S3")];
    const { task: b, batchId } = await mkLink(a.id, dupPhase);
    return { a, b, subs, batchId };
  }

  it("same phase: the card and its three sub-tasks count for each card", async () => {
    const { a, b, subs } = await pair();
    expect(await prog(p1)).toMatchObject({ done: 0, total: 8 });
    await tick(subs[0]!.id, a.id, "done");
    await tick(subs[1]!.id, b.id, "done");
    await tick(subs[2]!.id, b.id, "done");
    await patch(b.id, { status: "done" });
    expect(await prog(p1)).toMatchObject({ done: 4, total: 8, percent: 50 });
    expect(await prog(p2)).toMatchObject({ done: 0, total: 0 });
  });

  it("another phase: the duplicate's card and sub-task entries count there, with its own statuses", async () => {
    const { a, b, subs } = await pair(p2);
    expect(await find(b.id).then((t) => t.phaseId)).toBe(p2);
    expect(await prog(p1)).toMatchObject({ done: 0, total: 4 });
    expect(await prog(p2)).toMatchObject({ done: 0, total: 4 });
    await tick(subs[0]!.id, a.id, "done");
    await tick(subs[1]!.id, b.id, "done");
    await tick(subs[2]!.id, b.id, "done");
    expect(await prog(p1)).toMatchObject({ done: 1, total: 4, percent: 25 });
    expect(await prog(p2)).toMatchObject({ done: 2, total: 4, percent: 50 });
    // Project roll-up counts all eight entries once.
    const all = await list(pid);
    expect(all.progress).toMatchObject({ done: 3, total: 8 });
    const projects = (await as(ctx, ctx.admin, { method: "GET", url: "/api/projects" })).json() as {
      projects: { id: number; progress: { done: number; total: number } }[];
    };
    expect(projects.projects.find((p) => p.id === pid)!.progress).toMatchObject({ done: 3, total: 8 });
  });

  it("moving the duplicate keeps the link, moves its entries both ways, and undo restores them", async () => {
    const { a, b, subs } = await pair();
    await tick(subs[1]!.id, b.id, "done");
    const moved = await patch(b.id, { phaseId: p2 });
    expect(moved.statusCode).toBe(200);
    const batchId = (moved.json() as { batchId: string }).batchId;
    const bAfter = await find(b.id);
    expect(bAfter.phaseId).toBe(p2);
    expect(bAfter.linkedTaskIds).toEqual([a.id]);
    expect((await find(a.id)).linkedTaskIds).toEqual([b.id]);
    // The shared rows stay with the holder; B's entries follow B.
    expect((await find(subs[0]!.id)).phaseId).toBe(p1);
    expect(await prog(p1)).toMatchObject({ done: 0, total: 4 });
    expect(await prog(p2)).toMatchObject({ done: 1, total: 4 });
    expect((await undo(batchId)).statusCode).toBe(200);
    expect((await find(b.id)).phaseId).toBe(p1);
    expect(await prog(p1)).toMatchObject({ done: 1, total: 8 });
    expect(await prog(p2)).toMatchObject({ done: 0, total: 0 });
  });

  it("moving the holder takes only its own entries along", async () => {
    const { a, b, subs } = await pair();
    await tick(subs[0]!.id, b.id, "done");
    await patch(a.id, { phaseId: p2 });
    expect((await find(subs[0]!.id)).phaseId).toBe(p2);
    expect(await prog(p2)).toMatchObject({ done: 0, total: 4 });
    expect(await prog(p1)).toMatchObject({ done: 1, total: 4 });
    expect((await find(a.id)).linkedTaskIds).toEqual([b.id]);
    void b;
  });

  it("gates and unblocks by the phase of each card's open entries", async () => {
    // p1 predecessor of p2. The duplicate sits in p1 with an open own entry, the original in p2 is done.
    const a = await mk({ title: "A" }, p2);
    const s = await mk({ parentId: a.id, title: "S" }, p2);
    const { task: b } = await mkLink(a.id, p1);
    await patch(a.id, { status: "done" });
    await tick(s.id, a.id, "done");
    const dep = await as(ctx, ctx.admin, { method: "POST", url: `/api/phases/${p2}/dependencies`, payload: { predecessorId: p1 } });
    expect(dep.statusCode).toBe(201);
    // B (and its entry for S) live in p1 and are open, so p2 is blocked even though p2's own rows are done.
    const blocked = (await list(pid)).phases.find((p) => p.id === p2)!;
    expect(blocked.isBlocked).toBe(true);
    expect(blocked.progress).toMatchObject({ done: 2, total: 2 });
    expect((await list(pid)).phases.find((p) => p.id === p1)!.progress).toMatchObject({ done: 0, total: 2 });
    await patch(b.id, { status: "done" });
    expect((await list(pid)).phases.find((p) => p.id === p2)!.isBlocked).toBe(true);
    const r = await tick(s.id, b.id, "done"); if (r.statusCode !== 200) throw new Error(r.body);
    expect((await list(pid)).phases.find((p) => p.id === p2)!.isBlocked).toBe(false);
  });

  it("moving a started linked card into a blocked phase is refused", async () => {
    const { b, subs } = await pair();
    const x = await mk({ title: "X" }, p1);
    await sub(x.id, "open");
    await tick(subs[0]!.id, b.id, "done");
    // p2 waits on p1, which still has open work.
    await as(ctx, ctx.admin, { method: "POST", url: `/api/phases/${p2}/dependencies`, payload: { predecessorId: p1 } });
    expect((await patch(b.id, { phaseId: p2 })).statusCode).toBe(409);
  });

  it("notifies the owner of a non-holder card with its own open entries when a phase unblocks", async () => {
    // Original A (admin) in p1 finishes; duplicate B (editor) sits in p2 with an open own entry, B itself done.
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id, p2);
    await patch(b.id, { ownerId: editor.id, status: "done" });
    await as(ctx, ctx.admin, { method: "POST", url: `/api/phases/${p2}/dependencies`, payload: { predecessorId: p1 } });
    await patch(a.id, { status: "done" });
    await tick(s.id, a.id, "done");
    const types = () =>
      ctx.db.prepare("SELECT type FROM notifications WHERE user_id = ? AND type = 'phase_unblocked'").pluck().all(editor.id) as string[];
    expect(types()).toEqual(["phase_unblocked"]);
  });

  it("team overview counts each linked card with its own statuses and owner", async () => {
    const a = await mk({ title: "A" });
    const s1 = await sub(a.id, "S1");
    await sub(a.id, "S2");
    const { task: b } = await mkLink(a.id);
    await patch(b.id, { ownerId: editor.id });
    await tick(s1.id, b.id, "done");
    const team = (await as(ctx, ctx.admin, { method: "GET", url: "/api/overview/team" })).json() as {
      users: { userId: number; openTasks: number; doneTasks: number }[];
    };
    const mine = team.users.find((u) => u.userId === a.ownerId)!;
    const theirs = team.users.find((u) => u.userId === editor.id)!;
    // A and its two sub-task rows are open for the admin; B and its entries are the editor's.
    expect(mine).toMatchObject({ openTasks: 3, doneTasks: 0 });
    expect(theirs).toMatchObject({ openTasks: 2, doneTasks: 1 });
  });

  it("a project move shifts a shared sub-task row and both cards once", async () => {
    const a = await mk({ title: "A" });
    const s = await sub(a.id);
    const { task: b } = await mkLink(a.id);
    const before = { a: await find(a.id), b: await find(b.id), s: await find(s.id) };
    const res = await as(ctx, ctx.admin, {
      method: "POST",
      url: `/api/projects/${pid}/move`,
      payload: { startDate: "2030-01-14", predictedEndDate: "2030-07-05" },
    });
    expect(res.statusCode).toBe(200);
    const [a2, b2, s2] = [await find(a.id), await find(b.id), await find(s.id)];
    // Moved by the start's working days (5), once: the card pair and the shared row stay in step.
    expect(a2.startDate).toBe("2030-01-15");
    expect(b2.startDate).toBe(a2.startDate);
    expect(s2.startDate).toBe(a2.startDate);
    expect(s2.dueDate).toBe(a2.dueDate);
    expect(b2.dueDate).toBe(a2.dueDate);
    expect(a2.dueDate > before.a.dueDate).toBe(true);
    expect(before.b.startDate).toBe(before.a.startDate);
    expect(before.s.dueDate).toBe(before.a.dueDate);
  });
});
