import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { NotificationListDTO, PhaseDTO, PhaseListDTO, ProjectDetailDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, value, type TestContext } from "./helpers.js";
import type { TaskResultDTO } from "../src/services/taskService.js";
import { runReminderCheck } from "../src/services/reminderJob.js";

type User = { cookie: string; id: number };

let ctx: TestContext;
let pid: number;
let general: number;
let editor: User;
let viewer: User;
let outsider: User;

beforeEach(async () => {
  ctx = await setup();
  editor = await createUser(ctx, "editor@example.com");
  viewer = await createUser(ctx, "viewer@example.com");
  outsider = await createUser(ctx, "outsider@example.com");
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  for (const [u, role] of [[editor, "editor"], [viewer, "viewer"]] as const) {
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: u.id, role } });
  }
  general = (await list()).phases[0]!.id;
});
afterEach(async () => {
  await ctx.app.close();
});

const req = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: object, cookie = ctx.admin) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload }) });
const list = async (projectId = pid, cookie = ctx.admin) => (await req("GET", `/api/projects/${projectId}/phases`, undefined, cookie)).json() as PhaseListDTO;
const all = async () => (await list()).tasks;
const get = async (id: number) => (await all()).find((t) => t.id === id)!;
const kids = async (parentId: number) => (await all()).filter((t) => t.parentId === parentId).sort((a, b) => a.orderIndex - b.orderIndex);
const top = async (phaseId = general) =>
  (await all()).filter((t) => t.parentId === null && t.phaseId === phaseId).sort((a, b) => a.orderIndex - b.orderIndex);
const names = async (phaseId = general) => (await top(phaseId)).map((t) => t.title);
const undo = (batchId: string, cookie = ctx.admin) => req("POST", `/api/audit/batches/${batchId}/undo`, {}, cookie);

async function mk(extra: Record<string, unknown> = {}, phaseId = general, projectId = pid, cookie = ctx.admin): Promise<TaskDTO> {
  const res = await req("POST", `/api/projects/${projectId}/tasks`, { phaseId, title: "T", ...extra }, cookie);
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as TaskResultDTO).task;
}
const mkPhase = async (name: string) => ((await req("POST", `/api/projects/${pid}/phases`, { name })).json() as PhaseDTO).id;
async function link(id: number, cookie = ctx.admin) {
  const res = await req("POST", `/api/tasks/${id}/linked-sub-tasks`, undefined, cookie);
  return res;
}
/** A linked sub-tasks card of "Top" with sub-tasks A and B, and its copy "Top (copy)". */
async function linked() {
  const top1 = await mk({ title: "Top", reminderAt: "2030-01-10T09:00" });
  await req("PATCH", `/api/tasks/${top1.id}`, { isPinned: true });
  const a = await mk({ title: "A", parentId: top1.id });
  const b = await mk({ title: "B", parentId: top1.id });
  const res = (await (await link(top1.id)).json()) as TaskResultDTO;
  return { top: top1, copy: res.task, a, b, batchId: res.batchId };
}

describe("POST /api/tasks/:id/linked-sub-tasks", () => {
  it("copies the task into a second section right after it, with its tags, reminder and To do sub-tasks", async () => {
    const tag = (await req("POST", "/api/tags", { name: "bug", color: "#112233" })).json() as { id: number };
    const t = await mk({ title: "Write spec", description: "d", ownerId: editor.id, reminderAt: "2030-01-10T09:00" });
    await req("PATCH", `/api/tasks/${t.id}`, { isPinned: true });
    await req("PUT", `/api/tasks/${t.id}/tags`, { tagIds: [tag.id] });
    const a = await mk({ title: "A", parentId: t.id });
    await req("PATCH", `/api/tasks/${a.id}`, { status: "done" });
    await mk({ title: "After" });
    await req("PATCH", `/api/tasks/${t.id}`, { status: "in_progress" });

    const res = await link(t.id);
    expect(res.statusCode).toBe(201);
    const { task: copy, batchId } = res.json() as TaskResultDTO;
    expect(batchId).toEqual(expect.any(String));
    expect(copy).toMatchObject({
      title: "Write spec (copy)",
      description: "d",
      ownerId: editor.id,
      isPinned: true,
      reminderAt: "2030-01-10T09:00",
      status: "todo",
      completedAt: null,
      phaseId: general,
      tagIds: [tag.id],
      linkedId: t.id,
      linkedWithId: t.id,
    });
    const original = await get(t.id);
    expect(original).toMatchObject({ status: "in_progress", linkedId: t.id, linkedWithId: copy.id });
    expect(await names()).toEqual(["Write spec", "Write spec (copy)", "After"]);
    // Sub-tasks are copied at To do and mirror each other.
    const copied = await kids(copy.id);
    expect(copied.map((k) => [k.title, k.status])).toEqual([["A", "todo"]]);
    expect((await kids(t.id)).map((k) => [k.title, k.status])).toEqual([["A", "done"]]);
    expect(await value(ctx.db.unsafe("SELECT twin_id FROM tasks WHERE id = $1", [copied[0]!.id]))).toBe(a.id);
    // Both sections count towards progress: two tasks and their sub-tasks, one of them done.
    expect((await list()).phases[0]!.progress).toEqual({ done: 1, total: 5, percent: 20 });
  });

  it("holds at most two tasks, and needs a top-level task and editor access", async () => {
    const t = await mk();
    expect((await link(t.id, viewer.cookie)).statusCode).toBe(403);
    expect((await link(t.id, outsider.cookie)).statusCode).toBe(404);
    expect((await link(99999)).statusCode).toBe(404);
    const child = await mk({ parentId: t.id });
    expect((await link(child.id)).statusCode).toBe(400);
    expect((await link(t.id, editor.cookie)).statusCode).toBe(201);
    expect((await link(t.id)).statusCode).toBe(400);
    const copyId = (await get(t.id)).linkedWithId!;
    expect((await link(copyId)).statusCode).toBe(400);
  });

  it("is one undoable batch: undo removes the copy and its sub-tasks and the original is ordinary again; redo restores the link", async () => {
    const { top: t, batchId } = await linked();
    expect((await all()).length).toBe(6);
    const undone = await undo(batchId);
    expect(undone.statusCode).toBe(200);
    expect(await names()).toEqual(["Top"]);
    expect((await all()).length).toBe(3);
    expect(await get(t.id)).toMatchObject({ linkedId: null, linkedWithId: null });
    expect(await value(ctx.db.unsafe("SELECT COUNT(*) FROM tasks WHERE twin_id IS NOT NULL"))).toBe(0);
    const redo = await undo((undone.json() as { batchId: string }).batchId);
    expect(redo.statusCode).toBe(200);
    expect(await names()).toEqual(["Top", "Top (copy)"]);
    expect(await get(t.id)).toMatchObject({ linkedId: t.id, linkedWithId: expect.any(Number) });
  });

  it("works on the personal board", async () => {
    const board = (await req("GET", "/api/personal-project", undefined, editor.cookie)).json() as ProjectDetailDTO;
    const phase = (await list(board.project.id, editor.cookie)).phases[0]!.id;
    const t = await mk({ title: "Mine" }, phase, board.project.id, editor.cookie);
    expect((await link(t.id)).statusCode).toBe(404);
    expect((await link(t.id, editor.cookie)).statusCode).toBe(201);
  });
});

describe("replicated sub-tasks", () => {
  it("adds a sub-task to both sections, each at To do unless the creator asks for done", async () => {
    const { top: t, copy } = await linked();
    const created = (await (await req("POST", `/api/projects/${pid}/tasks`, { phaseId: general, parentId: t.id, title: "C", status: "done" })).json()) as TaskResultDTO;
    expect((await kids(t.id)).map((k) => [k.title, k.status])).toEqual([["A", "todo"], ["B", "todo"], ["C", "done"]]);
    expect((await kids(copy.id)).map((k) => [k.title, k.status])).toEqual([["A", "todo"], ["B", "todo"], ["C", "todo"]]);
    // Adding under the other section mirrors the other way.
    await mk({ title: "D", parentId: copy.id });
    expect((await kids(t.id)).map((k) => k.title)).toEqual(["A", "B", "C", "D"]);
    expect((await kids(copy.id)).map((k) => k.title)).toEqual(["A", "B", "C", "D"]);
    // One undo removes both.
    expect((await undo(created.batchId)).statusCode).toBe(200);
    expect((await kids(t.id)).map((k) => k.title)).toEqual(["A", "B", "D"]);
    expect((await kids(copy.id)).map((k) => k.title)).toEqual(["A", "B", "D"]);
  });

  it("renames, redescribes and reassigns in both, while each section ticks its own status", async () => {
    const { top: t, copy, a } = await linked();
    const twin = (await kids(copy.id))[0]!;
    const res = await req("PATCH", `/api/tasks/${a.id}`, { title: "Renamed", description: "why", ownerId: editor.id, status: "done" });
    expect(res.statusCode).toBe(200);
    expect(await get(a.id)).toMatchObject({ title: "Renamed", description: "why", ownerId: editor.id, status: "done" });
    expect(await get(twin.id)).toMatchObject({ title: "Renamed", description: "why", ownerId: editor.id, status: "todo" });
    await req("PATCH", `/api/tasks/${twin.id}`, { status: "done" });
    await req("PATCH", `/api/tasks/${a.id}`, { status: "todo" });
    expect((await get(a.id)).status).toBe("todo");
    expect((await get(twin.id)).status).toBe("done");
    expect((await kids(t.id)).length).toBe(2);
  });

  it("reorders in both", async () => {
    const { top: t, copy, b } = await linked();
    await req("PATCH", `/api/tasks/${b.id}`, { orderIndex: 0 });
    expect((await kids(t.id)).map((k) => k.title)).toEqual(["B", "A"]);
    expect((await kids(copy.id)).map((k) => k.title)).toEqual(["B", "A"]);
  });

  it("deletes from both, and one undo restores both", async () => {
    const { top: t, copy, a } = await linked();
    const del = (await (await req("DELETE", `/api/tasks/${a.id}`)).json()) as { batchId: string };
    expect((await kids(t.id)).map((k) => k.title)).toEqual(["B"]);
    expect((await kids(copy.id)).map((k) => k.title)).toEqual(["B"]);
    expect((await kids(t.id))[0]!.orderIndex).toBe(0);
    expect((await undo(del.batchId)).statusCode).toBe(200);
    expect((await kids(t.id)).map((k) => k.title)).toEqual(["A", "B"]);
    expect((await kids(copy.id)).map((k) => k.title)).toEqual(["A", "B"]);
  });

  it("duplicating a sub-task adds the copy to the other section too", async () => {
    const { top: t, copy, a } = await linked();
    const res = await req("POST", `/api/tasks/${a.id}/duplicate`);
    expect(res.statusCode).toBe(201);
    expect((await kids(t.id)).map((k) => k.title)).toEqual(["A", "A (copy)", "B"]);
    expect((await kids(copy.id)).map((k) => k.title)).toEqual(["A", "A (copy)", "B"]);
    // The copies mirror each other: renaming one renames the other.
    const copied = (await kids(t.id))[1]!;
    await req("PATCH", `/api/tasks/${copied.id}`, { title: "Second" });
    expect((await kids(copy.id)).map((k) => k.title)).toEqual(["A", "Second", "B"]);
  });
});

describe("a linked sub-tasks card moves as one", () => {
  it("moves both sections and their sub-tasks to another phase, side by side", async () => {
    const other = await mkPhase("B");
    await mk({ title: "resident" }, other);
    const { top: t, copy, a } = await linked();
    const res = await req("PATCH", `/api/tasks/${t.id}`, { phaseId: other, orderIndex: 0 });
    expect(res.statusCode).toBe(200);
    expect(await names(other)).toEqual(["Top", "Top (copy)", "resident"]);
    expect(await names(general)).toEqual([]);
    expect((await get(copy.id)).phaseId).toBe(other);
    expect((await get(a.id)).phaseId).toBe(other);
    expect((await kids(copy.id)).every((k) => k.phaseId === other)).toBe(true);
    expect(await get(t.id)).toMatchObject({ linkedWithId: copy.id });
    // One batch: undo puts everything back.
    expect((await undo((res.json() as TaskResultDTO).batchId)).statusCode).toBe(200);
    expect(await names(general)).toEqual(["Top", "Top (copy)"]);
    expect((await kids(copy.id)).every((k) => k.phaseId === general)).toBe(true);
  });

  it("reorders as one card, and another task never lands between the two sections", async () => {
    await mk({ title: "first" });
    const { top: t, copy } = await linked(); // order: first, Top, Top (copy)
    const last = await mk({ title: "last" });
    await req("PATCH", `/api/tasks/${copy.id}`, { orderIndex: 0 });
    expect(await names()).toEqual(["Top (copy)", "Top", "first", "last"]);
    // Moving it to the end keeps the pair together, in its order.
    await req("PATCH", `/api/tasks/${t.id}`, { orderIndex: 99 });
    expect((await names()).slice(-2).sort()).toEqual(["Top", "Top (copy)"]);
    // Dropping another task at an index between the two sections goes after the pair.
    const order = await top();
    const between = order.findIndex((x) => x.linkedId !== null) + 1;
    await req("PATCH", `/api/tasks/${last.id}`, { orderIndex: between });
    const final = await top();
    const linkedAt = final.map((x, i) => (x.linkedId !== null ? i : -1)).filter((i) => i >= 0);
    expect(linkedAt[1]! - linkedAt[0]!).toBe(1);
    expect(final.map((x) => x.orderIndex)).toEqual(final.map((_, i) => i));
  });

  it("applies a dock drop (pin and owner) to both sections in one undoable batch", async () => {
    const { top: t, copy } = await linked();
    const res = await req("PATCH", `/api/tasks/${t.id}`, { isPinned: false, applyToLinked: true });
    expect(res.statusCode).toBe(200);
    expect(await get(t.id)).toMatchObject({ isPinned: false });
    expect(await get(copy.id)).toMatchObject({ isPinned: false });
    expect((await undo((res.json() as TaskResultDTO).batchId)).statusCode).toBe(200);
    expect((await get(copy.id)).isPinned).toBe(true);
    expect((await get(t.id)).isPinned).toBe(true);

    // Without the flag only that section changes.
    await req("PATCH", `/api/tasks/${t.id}`, { isPinned: false });
    expect(await get(copy.id)).toMatchObject({ isPinned: true });

    // Delegate hands both over and notifies the new owner of each.
    const handed = await req("PATCH", `/api/tasks/${t.id}`, { ownerId: editor.id, applyToLinked: true });
    expect(handed.statusCode).toBe(200);
    expect(await get(copy.id)).toMatchObject({ ownerId: editor.id });
    const inbox = (await req("GET", "/api/notifications", undefined, editor.cookie)).json() as NotificationListDTO;
    expect(inbox.notifications.filter((n) => n.type === "task_delegated").map((n) => n.entityId).sort()).toEqual([t.id, copy.id].sort());
    // The flag only makes sense on a linked sub-tasks card.
    const plain = await mk({ title: "plain" });
    expect((await req("PATCH", `/api/tasks/${plain.id}`, { isPinned: true, applyToLinked: true })).statusCode).toBe(400);
  });

  it("keeps sections independent otherwise: status, tags, owner and reminder", async () => {
    const { top: t, copy } = await linked();
    const tag = (await req("POST", "/api/tags", { name: "x", color: "#112233" })).json() as { id: number };
    await req("PUT", `/api/tasks/${copy.id}/tags`, { tagIds: [tag.id] });
    await req("PATCH", `/api/tasks/${copy.id}`, { status: "review", reminderAt: "2030-02-01T12:00", ownerId: editor.id });
    expect(await get(t.id)).toMatchObject({ status: "todo", tagIds: [], reminderAt: "2030-01-10T09:00", ownerId: 1 });
    expect(await get(copy.id)).toMatchObject({ status: "review", tagIds: [tag.id], reminderAt: "2030-02-01T12:00", ownerId: editor.id });
  });

  it("notifies each section's owner of its own reminder, once", async () => {
    const { top: t, copy } = await linked();
    await req("PATCH", `/api/tasks/${copy.id}`, { ownerId: editor.id });
    expect((await runReminderCheck(ctx.db, new Date("2030-01-10T09:00:00.000Z"))).notified.sort()).toEqual([t.id, copy.id].sort());
    expect((await runReminderCheck(ctx.db, new Date("2030-01-10T09:01:00.000Z"))).notified).toEqual([]);
  });
});

describe("unlinking sub-tasks", () => {
  it("deleting one section leaves the other as an ordinary card with ordinary sub-tasks; undo restores the link", async () => {
    const { top: t, copy } = await linked();
    const del = (await (await req("DELETE", `/api/tasks/${t.id}`)).json()) as { batchId: string };
    expect(await get(copy.id)).toMatchObject({ linkedId: null, linkedWithId: null });
    expect(await value(ctx.db.unsafe("SELECT COUNT(*) FROM tasks WHERE twin_id IS NOT NULL OR linked_id IS NOT NULL"))).toBe(0);
    // Its sub-tasks are ordinary: renaming one no longer touches anything else.
    const sub = (await kids(copy.id))[0]!;
    await req("PATCH", `/api/tasks/${sub.id}`, { title: "solo" });
    expect((await kids(copy.id)).map((k) => k.title)).toEqual(["solo", "B"]);
    await req("PATCH", `/api/tasks/${sub.id}`, { title: "A" });
    expect((await link(copy.id)).statusCode).toBe(201); // and it can be linked again

    // Undo the delete in a fresh linked card.
    const fresh = await linked();
    const del2 = (await (await req("DELETE", `/api/tasks/${fresh.copy.id}`)).json()) as { batchId: string };
    expect(await get(fresh.top.id)).toMatchObject({ linkedId: null });
    expect((await undo(del2.batchId)).statusCode).toBe(200);
    expect(await get(fresh.top.id)).toMatchObject({ linkedId: fresh.top.id, linkedWithId: fresh.copy.id });
    expect(await get(fresh.copy.id)).toMatchObject({ linkedId: fresh.top.id, linkedWithId: fresh.top.id });
    expect((await kids(fresh.copy.id)).length).toBe(2);
    expect(del.batchId).toBeTruthy();
  });

  it("deleting a section removes its sub-tasks but leaves the other's", async () => {
    const { top: t, copy } = await linked();
    await req("DELETE", `/api/tasks/${copy.id}`);
    expect((await kids(copy.id)).length).toBe(0);
    expect((await kids(t.id)).map((k) => k.title)).toEqual(["A", "B"]);
    expect((await all()).length).toBe(3);
  });

  it("moving a linked sub-tasks card to the board or to the roadmap moves both sections together", async () => {
    const { top: t, copy } = await linked();
    const toBoard = await req("POST", `/api/tasks/${t.id}/move-to-board`, {});
    expect(toBoard.statusCode).toBe(200);
    const board = (await req("GET", "/api/personal-project")).json() as ProjectDetailDTO;
    const onBoard = (await list(board.project.id)).tasks.filter((x) => x.parentId === null);
    expect(onBoard.map((x) => x.id).sort()).toEqual([t.id, copy.id].sort());
    expect(onBoard.find((x) => x.id === copy.id)).toMatchObject({ linkedId: t.id, linkedWithId: t.id });
    expect(onBoard.find((x) => x.id === t.id)).toMatchObject({ reminderAt: "2030-01-10T09:00", linkedWithId: copy.id });
    expect(await value(ctx.db.unsafe("SELECT COUNT(*) FROM tasks WHERE parent_id = $1 AND project_id = $2", [copy.id, board.project.id]))).toBe(2);
    // Undoing the move brings both back.
    expect((await undo((toBoard.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(await get(copy.id)).toMatchObject({ linkedId: t.id, linkedWithId: t.id });
    expect((await list(pid)).tasks.filter((x) => x.parentId === null && x.linkedId !== null).length).toBe(2);

    // A board linked card moves to the roadmap whole as well.
    const phase = (await list(board.project.id)).phases[0]!.id;
    const mine = await mk({ title: "Mine" }, phase, board.project.id);
    const mineCopy = ((await (await link(mine.id)).json()) as TaskResultDTO).task;
    const toRoad = await req("POST", `/api/tasks/${mine.id}/move-to-roadmap`, { projectId: pid, phaseId: general });
    expect(toRoad.statusCode).toBe(200);
    const road = (await list(pid)).tasks;
    expect(road.find((x) => x.id === mineCopy.id)).toMatchObject({ linkedId: mine.id, linkedWithId: mine.id });
    expect(road.find((x) => x.id === mine.id)).toMatchObject({ linkedId: mine.id });
  });

  it("unlink splits the card into two adjacent ordinary cards with their own sub-tasks; undo relinks", async () => {
    await mk({ title: "before" });
    const { top: t, copy } = await linked();
    const res = await req("POST", `/api/tasks/${copy.id}/unlink`);
    expect(res.statusCode).toBe(200);
    expect(await names()).toEqual(["before", "Top", "Top (copy)"]);
    expect(await get(t.id)).toMatchObject({ linkedId: null, linkedWithId: null });
    expect(await get(copy.id)).toMatchObject({ linkedId: null, linkedWithId: null });
    expect((await kids(t.id)).length).toBe(2);
    expect((await kids(copy.id)).length).toBe(2);
    // Edits no longer replicate.
    await req("PATCH", `/api/tasks/${(await kids(t.id))[0]!.id}`, { title: "only here" });
    expect((await kids(copy.id)).map((k) => k.title)).toEqual(["A", "B"]);
    // Not linked any more.
    expect((await req("POST", `/api/tasks/${t.id}/unlink`)).statusCode).toBe(400);

    const fresh = await linked();
    const unlinked = (await (await req("POST", `/api/tasks/${fresh.top.id}/unlink`)).json()) as TaskResultDTO;
    expect((await undo(unlinked.batchId)).statusCode).toBe(200);
    expect(await get(fresh.top.id)).toMatchObject({ linkedId: fresh.top.id, linkedWithId: fresh.copy.id });
    expect(await value(ctx.db.unsafe("SELECT COUNT(*) FROM tasks WHERE parent_id = $1 AND twin_id IS NOT NULL", [fresh.copy.id]))).toBe(2);
  });

  it("unlink needs editor access", async () => {
    const { top: t } = await linked();
    expect((await req("POST", `/api/tasks/${t.id}/unlink`, undefined, viewer.cookie)).statusCode).toBe(403);
    expect((await req("POST", `/api/tasks/${t.id}/unlink`, undefined, outsider.cookie)).statusCode).toBe(404);
  });
});
