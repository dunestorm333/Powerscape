import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BacklogDTO, LinkCandidateDTO, PhaseDTO, PhaseListDTO, ProjectDetailDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, value, type TestContext } from "./helpers.js";
import type { LinkResultDTO } from "../src/services/linkedSubtasksService.js";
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
const link = (id: number, targetId: number, mode?: "merge" | "overwrite", cookie = ctx.admin) =>
  req("POST", `/api/tasks/${id}/link-subtasks`, { targetId, ...(mode ? { mode } : {}) }, cookie);
const unlink = (id: number, cookie = ctx.admin) => req("POST", `/api/tasks/${id}/unlink-subtasks`, undefined, cookie);
const candidates = async (id: number, q?: string, cookie = ctx.admin) =>
  (await req("GET", `/api/tasks/${id}/link-candidates${q === undefined ? "" : `?q=${encodeURIComponent(q)}`}`, undefined, cookie)).json() as LinkCandidateDTO[];
const subs = async (id: number) => (await kids(id)).map((k) => k.title);
const twins = async () => value(ctx.db.unsafe("SELECT COUNT(*) FROM tasks WHERE twin_id IS NOT NULL"));
const linkedCount = async () => value(ctx.db.unsafe("SELECT COUNT(*) FROM tasks WHERE linked_with_id IS NOT NULL"));

/** Two tasks, "Top" with sub-tasks A and B, and "Other" without any. */
async function pair(withOtherSubs: string[] = []) {
  const t = await mk({ title: "Top" });
  const a = await mk({ title: "A", parentId: t.id });
  const b = await mk({ title: "B", parentId: t.id });
  const other = await mk({ title: "Other" });
  for (const title of withOtherSubs) await mk({ title, parentId: other.id });
  return { t, a, b, other };
}
async function linkedPair() {
  const p = await pair();
  const res = (await (await link(p.t.id, p.other.id)).json()) as LinkResultDTO;
  return { ...p, batchId: res.batchId };
}

describe("GET /api/tasks/:id/link-candidates", () => {
  it("lists the other top-level, unlinked tasks of the same board with phase, owner and sub-task count", async () => {
    const second = await mkPhase("Second");
    const { t, other } = await pair(["x"]);
    const far = await mk({ title: "Far away", ownerId: editor.id }, second);
    const c = await candidates(t.id);
    expect(c.map((x) => x.id)).toEqual([other.id, far.id]); // board order; neither itself nor sub-tasks
    expect(c[0]).toMatchObject({ title: "Other", phaseId: general, phaseName: expect.any(String), ownerId: 1, ownerName: "Ada Admin", subtaskCount: 1 });
    expect(c[1]).toMatchObject({ phaseId: second, phaseName: "Second", ownerId: editor.id, subtaskCount: 0 });
    // Another project's tasks are not offered.
    const pid2 = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
    const ph2 = (await list(pid2)).phases[0]!.id;
    await mk({ title: "Elsewhere" }, ph2, pid2);
    expect((await candidates(t.id)).map((x) => x.title)).not.toContain("Elsewhere");
  });

  it("searches by title (case-insensitive, literal wildcards) and drops tasks that are already linked", async () => {
    const { t, other } = await pair();
    await mk({ title: "Design review" });
    await mk({ title: "100% done" });
    expect((await candidates(t.id, "DESIGN")).map((x) => x.title)).toEqual(["Design review"]);
    expect((await candidates(t.id, "%")).map((x) => x.title)).toEqual(["100% done"]);
    expect((await candidates(t.id, "zzz")).length).toBe(0);
    const third = await mk({ title: "Third" });
    await link(other.id, third.id);
    expect((await candidates(t.id)).map((x) => x.id)).not.toContain(other.id);
    expect((await candidates(t.id)).map((x) => x.id)).not.toContain(third.id);
  });

  it("is scoped to My board and to the backlog", async () => {
    const board = (await req("GET", "/api/personal-project", undefined, editor.cookie)).json() as ProjectDetailDTO;
    const phase = (await list(board.project.id, editor.cookie)).phases[0]!.id;
    const m1 = await mk({ title: "Mine 1" }, phase, board.project.id, editor.cookie);
    const m2 = await mk({ title: "Mine 2" }, phase, board.project.id, editor.cookie);
    await mk({ title: "Roadmap task" });
    expect((await candidates(m1.id, undefined, editor.cookie)).map((x) => x.id)).toEqual([m2.id]);
    const b1 = ((await (await req("POST", "/api/backlog/tasks", { title: "B1" })).json()) as TaskDTO).id;
    const b2 = ((await (await req("POST", "/api/backlog/tasks", { title: "B2" })).json()) as TaskDTO).id;
    expect((await candidates(b1)).map((x) => x.id)).toEqual([b2]);
    expect((await candidates(b2, undefined, editor.cookie)).length).toBe(1);
  });

  it("needs editor access on a top-level task", async () => {
    const { t, a } = await pair();
    expect((await req("GET", `/api/tasks/${t.id}/link-candidates`, undefined, viewer.cookie)).statusCode).toBe(403);
    expect((await req("GET", `/api/tasks/${t.id}/link-candidates`, undefined, outsider.cookie)).statusCode).toBe(404);
    expect((await req("GET", `/api/tasks/${a.id}/link-candidates`)).statusCode).toBe(400);
    expect((await req("GET", "/api/tasks/99999/link-candidates")).statusCode).toBe(404);
  });
});

describe("POST /api/tasks/:id/link-subtasks", () => {
  it("links with no sub-tasks on either side at once, keeping two separate cards", async () => {
    const x = await mk({ title: "X", status: "in_progress" });
    const y = await mk({ title: "Y" });
    const res = await link(x.id, y.id);
    expect(res.statusCode).toBe(200);
    const body = res.json() as LinkResultDTO;
    expect(body.batchId).toEqual(expect.any(String));
    expect(body.task).toMatchObject({ id: x.id, linkedWithId: y.id });
    expect(body.partner).toMatchObject({ id: y.id, linkedWithId: x.id });
    expect(await names()).toEqual(["X", "Y"]);
    expect(await get(x.id)).toMatchObject({ status: "in_progress", linkedWithId: y.id });
    expect(await get(y.id)).toMatchObject({ status: "todo", linkedWithId: x.id });
    expect(await twins()).toBe(0);
  });

  it("copies this task's sub-tasks to a target without any (To do there), and takes the target's when only it has them", async () => {
    const { t, a, other } = await pair();
    await req("PATCH", `/api/tasks/${a.id}`, { status: "done" });
    await link(t.id, other.id);
    expect((await kids(other.id)).map((k) => [k.title, k.status])).toEqual([["A", "todo"], ["B", "todo"]]);
    expect((await kids(t.id)).map((k) => [k.title, k.status])).toEqual([["A", "done"], ["B", "todo"]]);
    expect(await twins()).toBe(4);

    const p = await mk({ title: "Has none" });
    const q = await mk({ title: "Has two" });
    await mk({ title: "q1", parentId: q.id });
    await mk({ title: "q2", parentId: q.id });
    await link(p.id, q.id); // this task has none: it takes the chosen task's
    expect(await subs(p.id)).toEqual(["q1", "q2"]);
    expect(await subs(q.id)).toEqual(["q1", "q2"]);
  });

  it("answers 409 SUBTASKS_CONFLICT when both have sub-tasks and no mode is given, changing nothing", async () => {
    const { t, other } = await pair(["X", "Y", "Z"]);
    const res = await link(t.id, other.id);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: "SUBTASKS_CONFLICT", details: { subtaskCount: 2, targetSubtaskCount: 3, subtasks: [{ title: "A" }, { title: "B" }].map((x) => expect.objectContaining(x)), targetSubtasks: ["X", "Y", "Z"].map((title) => expect.objectContaining({ title })) } });
    expect(await subs(t.id)).toEqual(["A", "B"]);
    expect(await subs(other.id)).toEqual(["X", "Y", "Z"]);
    expect(await linkedCount()).toBe(0);
  });

  it("Merge: this task's sub-tasks first, then the target's, on both cards; the target's all end up open, this task keeps its own", async () => {
    const { t, a, other } = await pair(["X", "Y"]);
    await req("PATCH", `/api/tasks/${a.id}`, { status: "done" });
    const xs = (await kids(other.id))[0]!;
    await req("PATCH", `/api/tasks/${xs.id}`, { status: "done" });
    const res = await link(t.id, other.id, "merge");
    expect(res.statusCode).toBe(200);
    expect(await subs(t.id)).toEqual(["A", "B", "X", "Y"]);
    expect(await subs(other.id)).toEqual(["A", "B", "X", "Y"]);
    expect((await kids(t.id)).map((k) => k.orderIndex)).toEqual([0, 1, 2, 3]);
    expect((await kids(other.id)).map((k) => k.orderIndex)).toEqual([0, 1, 2, 3]);
    expect((await kids(t.id)).map((k) => k.status)).toEqual(["done", "todo", "todo", "todo"]);
    expect((await kids(other.id)).map((k) => k.status)).toEqual(["todo", "todo", "todo", "todo"]);
    expect(await twins()).toBe(8);
  });

  it("Overwrite: the target's own sub-tasks are deleted and replaced by this task's", async () => {
    const { t, other } = await pair(["X", "Y", "Z"]);
    const res = await link(t.id, other.id, "overwrite");
    expect(res.statusCode).toBe(200);
    expect(await subs(other.id)).toEqual(["A", "B"]);
    expect(await subs(t.id)).toEqual(["A", "B"]);
    expect(await value(ctx.db.unsafe("SELECT COUNT(*) FROM tasks WHERE title IN ('X','Y','Z')"))).toBe(0);
    expect((await all()).length).toBe(6);
  });

  it("is one undoable batch for none, one-sided, merge and overwrite; redo restores the link", async () => {
    // Merge
    const m = await pair(["X"]);
    const merged = (await (await link(m.t.id, m.other.id, "merge")).json()) as LinkResultDTO;
    const before = (await all()).length;
    const undone = await undo(merged.batchId);
    expect(undone.statusCode).toBe(200);
    expect(await subs(m.t.id)).toEqual(["A", "B"]);
    expect(await subs(m.other.id)).toEqual(["X"]);
    expect(await linkedCount()).toBe(0);
    expect(await twins()).toBe(0);
    expect((await kids(m.other.id))[0]!.orderIndex).toBe(0);
    expect((await undo((undone.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(await subs(m.other.id)).toEqual(["A", "B", "X"]);
    expect((await all()).length).toBe(before);
    expect(await get(m.t.id)).toMatchObject({ linkedWithId: m.other.id });

    // Overwrite restores the deleted sub-tasks
    const o = await pair(["P", "Q"]);
    const over = (await (await link(o.t.id, o.other.id, "overwrite")).json()) as LinkResultDTO;
    expect(await subs(o.other.id)).toEqual(["A", "B"]);
    expect((await undo(over.batchId)).statusCode).toBe(200);
    expect(await subs(o.other.id)).toEqual(["P", "Q"]);
    expect(await subs(o.t.id)).toEqual(["A", "B"]);

    // One-sided and none
    const s = await pair();
    const one = (await (await link(s.t.id, s.other.id)).json()) as LinkResultDTO;
    expect((await undo(one.batchId)).statusCode).toBe(200);
    expect(await subs(s.other.id)).toEqual([]);
    expect(await get(s.t.id)).toMatchObject({ linkedWithId: null });
  });

  it("records activity entries for both tasks in the batch", async () => {
    const { t, other, batchId } = await linkedPair();
    const rows = await ctx.db.unsafe("SELECT entity_id, new_values FROM audit_log WHERE batch_id = $1 AND entity_type = 'task'", [batchId]);
    const ids = rows.map((r) => r.entity_id as number);
    expect(ids).toEqual(expect.arrayContaining([t.id, other.id]));
    const link1 = rows.find((r) => r.entity_id === t.id)!;
    expect((link1.new_values as { linked_with_id: number; title: string }).linked_with_id).toBe(other.id);
  });

  it("reopens a Done task that receives open sub-tasks", async () => {
    const { t, other } = await pair();
    await req("PATCH", `/api/tasks/${t.id}`, { status: "done" }); // refused: open sub-tasks
    const done = await mk({ title: "Done one" });
    await req("PATCH", `/api/tasks/${done.id}`, { status: "done" });
    await link(t.id, done.id);
    expect(await get(done.id)).toMatchObject({ status: "review" });
    expect(other.id).toBeGreaterThan(0);
  });

  it("validates: top-level tasks, same board, one link per task, editor access", async () => {
    const { t, a, other } = await pair();
    expect((await link(t.id, t.id)).statusCode).toBe(400);
    expect((await link(a.id, other.id)).statusCode).toBe(400);
    expect((await link(t.id, a.id)).statusCode).toBe(400);
    expect((await link(t.id, 99999)).statusCode).toBe(404);
    expect((await link(99999, t.id)).statusCode).toBe(404);
    expect((await link(t.id, other.id, undefined, viewer.cookie)).statusCode).toBe(403);
    expect((await link(t.id, other.id, undefined, outsider.cookie)).statusCode).toBe(404);
    expect((await req("POST", `/api/tasks/${t.id}/link-subtasks`, { targetId: other.id, mode: "nope" })).statusCode).toBe(400);
    expect((await req("POST", `/api/tasks/${t.id}/link-subtasks`, {})).statusCode).toBe(400);

    const pid2 = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
    const ph2 = (await list(pid2)).phases[0]!.id;
    const foreign = await mk({ title: "Foreign" }, ph2, pid2);
    expect((await link(t.id, foreign.id)).statusCode).toBe(400);
    const board = (await req("GET", "/api/personal-project")).json() as ProjectDetailDTO;
    const mine = await mk({ title: "Mine" }, (await list(board.project.id)).phases[0]!.id, board.project.id);
    expect((await link(t.id, mine.id)).statusCode).toBe(400);

    expect((await link(t.id, other.id, undefined, editor.cookie)).statusCode).toBe(200);
    const third = await mk({ title: "Third" });
    expect((await link(t.id, third.id)).statusCode).toBe(400);
    expect((await link(third.id, other.id)).statusCode).toBe(400);
    expect((await link(other.id, third.id)).statusCode).toBe(400);
  });

  it("works on My board and in the backlog", async () => {
    const board = (await req("GET", "/api/personal-project", undefined, editor.cookie)).json() as ProjectDetailDTO;
    const phase = (await list(board.project.id, editor.cookie)).phases[0]!.id;
    const m1 = await mk({ title: "Mine 1" }, phase, board.project.id, editor.cookie);
    const m2 = await mk({ title: "Mine 2" }, phase, board.project.id, editor.cookie);
    expect((await link(m1.id, m2.id)).statusCode).toBe(404); // admin can't see another's board
    expect((await link(m1.id, m2.id, undefined, editor.cookie)).statusCode).toBe(200);
    const b1 = ((await (await req("POST", "/api/backlog/tasks", { title: "B1" })).json()) as TaskDTO).id;
    const b2 = ((await (await req("POST", "/api/backlog/tasks", { title: "B2" })).json()) as TaskDTO).id;
    expect((await link(b1, b2, undefined, editor.cookie)).statusCode).toBe(200);
    const bl = (await req("GET", "/api/backlog")).json() as BacklogDTO;
    expect(bl.tasks.find((x) => x.id === b1)).toMatchObject({ linkedWithId: b2 });
  });
});

describe("shared sub-task list", () => {
  it("adds a sub-task to both, each at To do unless the creator asks for done; one undo removes both", async () => {
    const { t, other } = await linkedPair();
    const created = (await (await req("POST", `/api/projects/${pid}/tasks`, { phaseId: general, parentId: t.id, title: "C", status: "done" })).json()) as TaskResultDTO;
    expect((await kids(t.id)).map((k) => [k.title, k.status])).toEqual([["A", "todo"], ["B", "todo"], ["C", "done"]]);
    expect((await kids(other.id)).map((k) => [k.title, k.status])).toEqual([["A", "todo"], ["B", "todo"], ["C", "todo"]]);
    await mk({ title: "D", parentId: other.id });
    expect(await subs(t.id)).toEqual(["A", "B", "C", "D"]);
    expect(await subs(other.id)).toEqual(["A", "B", "C", "D"]);
    expect((await undo(created.batchId)).statusCode).toBe(200);
    expect(await subs(t.id)).toEqual(["A", "B", "D"]);
    expect(await subs(other.id)).toEqual(["A", "B", "D"]);
  });

  it("renames in both while each task ticks its own status", async () => {
    const { t, other, a } = await linkedPair();
    const twin = (await kids(other.id))[0]!;
    const res = await req("PATCH", `/api/tasks/${a.id}`, { title: "Renamed", description: "why", status: "done" });
    expect(res.statusCode).toBe(200);
    expect(await get(a.id)).toMatchObject({ title: "Renamed", description: "why", status: "done" });
    expect(await get(twin.id)).toMatchObject({ title: "Renamed", description: "why", status: "todo" });
    await req("PATCH", `/api/tasks/${twin.id}`, { status: "done" });
    await req("PATCH", `/api/tasks/${a.id}`, { status: "todo" });
    expect((await get(a.id)).status).toBe("todo");
    expect((await get(twin.id)).status).toBe("done");
    expect((await kids(t.id)).length).toBe(2);
  });

  it("reorders in both and deletes from both; one undo restores", async () => {
    const { t, other, a, b } = await linkedPair();
    await req("PATCH", `/api/tasks/${b.id}`, { orderIndex: 0 });
    expect(await subs(t.id)).toEqual(["B", "A"]);
    expect(await subs(other.id)).toEqual(["B", "A"]);
    const del = (await (await req("DELETE", `/api/tasks/${a.id}`)).json()) as { batchId: string };
    expect(await subs(t.id)).toEqual(["B"]);
    expect(await subs(other.id)).toEqual(["B"]);
    expect((await kids(other.id))[0]!.orderIndex).toBe(0);
    expect((await undo(del.batchId)).statusCode).toBe(200);
    expect(await subs(t.id)).toEqual(["B", "A"]);
    expect(await subs(other.id)).toEqual(["B", "A"]);
  });

  it("duplicating a sub-task adds the copy to the partner too; duplicating a linked task gives an unlinked copy", async () => {
    const { t, other, a } = await linkedPair();
    expect((await req("POST", `/api/tasks/${a.id}/duplicate`)).statusCode).toBe(201);
    expect(await subs(t.id)).toEqual(["A", "A (copy)", "B"]);
    expect(await subs(other.id)).toEqual(["A", "A (copy)", "B"]);
    const copy = ((await (await req("POST", `/api/tasks/${t.id}/duplicate`)).json()) as TaskResultDTO).task;
    expect(copy.linkedWithId).toBeNull();
    expect(await get(t.id)).toMatchObject({ linkedWithId: other.id });
    expect(await subs(copy.id)).toEqual(["A", "A (copy)", "B"]);
    // The copy's sub-tasks are independent: renaming one leaves the shared list alone.
    await req("PATCH", `/api/tasks/${(await kids(copy.id))[0]!.id}`, { title: "solo" });
    expect(await subs(t.id)).toEqual(["A", "A (copy)", "B"]);
  });

  it("keeps the cards independent: phase, order, status, tags, owner, reminder and pin", async () => {
    const second = await mkPhase("Second");
    const { t, other } = await linkedPair();
    const tag = (await req("POST", "/api/tags", { name: "x", color: "#112233" })).json() as { id: number };
    await req("PUT", `/api/tasks/${other.id}/tags`, { tagIds: [tag.id] });
    await req("PATCH", `/api/tasks/${other.id}`, { status: "review", reminderAt: "2030-02-01T12:00", ownerId: editor.id, isPinned: true });
    expect(await get(t.id)).toMatchObject({ status: "todo", tagIds: [], reminderAt: null, ownerId: 1, isPinned: false });
    expect(await get(other.id)).toMatchObject({ status: "review", tagIds: [tag.id], reminderAt: "2030-02-01T12:00", ownerId: editor.id, isPinned: true });
    // Moving one to another phase takes only it (and its own sub-tasks) along.
    const res = await req("PATCH", `/api/tasks/${other.id}`, { phaseId: second, orderIndex: 0 });
    expect(res.statusCode).toBe(200);
    expect(await names(second)).toEqual(["Other"]);
    expect(await names(general)).toEqual(["Top"]);
    expect((await kids(other.id)).every((k) => k.phaseId === second)).toBe(true);
    expect((await kids(t.id)).every((k) => k.phaseId === general)).toBe(true);
    expect(await get(t.id)).toMatchObject({ linkedWithId: other.id });
    // The shared list still mirrors across phases.
    await mk({ title: "C", parentId: t.id });
    expect(await subs(other.id)).toEqual(["A", "B", "C"]);
    expect((await kids(other.id))[2]!.phaseId).toBe(second);
    // Another task can land between linked cards: they are ordinary cards.
    const between = await mk({ title: "between" });
    await req("PATCH", `/api/tasks/${between.id}`, { orderIndex: 0 });
    expect(await names()).toEqual(["between", "Top"]);
  });
});

describe("unlinking", () => {
  it("gives each task its own copy of the list with its own status; edits no longer mirror; undo relinks", async () => {
    const { t, other, a } = await linkedPair();
    const twin = (await kids(other.id))[0]!;
    await req("PATCH", `/api/tasks/${a.id}`, { status: "done" });
    const res = await unlink(other.id);
    expect(res.statusCode).toBe(200);
    const body = res.json() as LinkResultDTO;
    expect(body.task).toMatchObject({ id: other.id, linkedWithId: null });
    expect(body.partner).toMatchObject({ id: t.id, linkedWithId: null });
    expect(await linkedCount()).toBe(0);
    expect(await twins()).toBe(0);
    expect((await kids(t.id)).map((k) => [k.title, k.status])).toEqual([["A", "done"], ["B", "todo"]]);
    expect((await kids(other.id)).map((k) => [k.title, k.status])).toEqual([["A", "todo"], ["B", "todo"]]);
    await req("PATCH", `/api/tasks/${twin.id}`, { title: "only here" });
    expect(await subs(t.id)).toEqual(["A", "B"]);
    await mk({ title: "C", parentId: t.id });
    expect(await subs(other.id)).toEqual(["only here", "B"]);
    expect((await unlink(t.id)).statusCode).toBe(400);

    const fresh = await linkedPair();
    const unlinked = (await (await unlink(fresh.t.id)).json()) as LinkResultDTO;
    expect((await undo(unlinked.batchId)).statusCode).toBe(200);
    expect(await get(fresh.t.id)).toMatchObject({ linkedWithId: fresh.other.id });
    expect(await value(ctx.db.unsafe("SELECT COUNT(*) FROM tasks WHERE parent_id = $1 AND twin_id IS NOT NULL", [fresh.other.id]))).toBe(2);
    // And it can be linked again.
    await unlink(fresh.t.id);
    expect((await link(fresh.other.id, fresh.t.id, "merge")).statusCode).toBe(200);
  });

  it("needs editor access", async () => {
    const { t } = await linkedPair();
    expect((await unlink(t.id, viewer.cookie)).statusCode).toBe(403);
    expect((await unlink(t.id, outsider.cookie)).statusCode).toBe(404);
  });

  it("deleting a linked task unlinks it first; the partner keeps its sub-tasks; undo restores the link", async () => {
    const { t, other } = await linkedPair();
    const del = (await (await req("DELETE", `/api/tasks/${t.id}`)).json()) as { batchId: string };
    expect(await get(other.id)).toMatchObject({ linkedWithId: null });
    expect(await subs(other.id)).toEqual(["A", "B"]);
    expect(await twins()).toBe(0);
    expect((await undo(del.batchId)).statusCode).toBe(200);
    expect(await get(other.id)).toMatchObject({ linkedWithId: t.id });
    expect(await get(t.id)).toMatchObject({ linkedWithId: other.id });
    expect(await subs(t.id)).toEqual(["A", "B"]);
    expect(await twins()).toBe(4);
  });

  it("moving a linked task to the board, the backlog or the roadmap unlinks it; the other stays", async () => {
    const { t, other } = await linkedPair();
    const toBoard = await req("POST", `/api/tasks/${t.id}/move-to-board`, {});
    expect(toBoard.statusCode).toBe(200);
    expect(await get(other.id)).toMatchObject({ linkedWithId: null });
    expect(await subs(other.id)).toEqual(["A", "B"]);
    expect(await linkedCount()).toBe(0);
    expect(await twins()).toBe(0);
    const board = (await req("GET", "/api/personal-project")).json() as ProjectDetailDTO;
    expect((await list(board.project.id)).tasks.find((x) => x.id === t.id)).toMatchObject({ linkedWithId: null });
    expect((await undo((toBoard.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(await get(other.id)).toMatchObject({ linkedWithId: t.id });
    expect(await twins()).toBe(4);

    const toBacklog = await req("POST", `/api/tasks/${other.id}/move-to-backlog`);
    expect(toBacklog.statusCode).toBe(200);
    expect(await get(t.id)).toMatchObject({ linkedWithId: null });
    expect(await linkedCount()).toBe(0);
    expect(await twins()).toBe(0);
    await req("POST", `/api/tasks/${other.id}/move-to-roadmap`, { projectId: pid, phaseId: general });

    // From the board to the roadmap.
    const phase = (await list(board.project.id)).phases[0]!.id;
    const m1 = await mk({ title: "M1" }, phase, board.project.id);
    const m2 = await mk({ title: "M2" }, phase, board.project.id);
    await link(m1.id, m2.id);
    const toRoad = await req("POST", `/api/tasks/${m1.id}/move-to-roadmap`, { projectId: pid, phaseId: general });
    expect(toRoad.statusCode).toBe(200);
    expect((await list(board.project.id)).tasks.find((x) => x.id === m2.id)).toMatchObject({ linkedWithId: null });
    expect(await get(m1.id)).toMatchObject({ linkedWithId: null });
  });
});

describe("migration 005", () => {
  it("unlinks old pairs into independent tasks and drops the pairing data", async () => {
    const cols = await ctx.db.unsafe("SELECT column_name FROM information_schema.columns WHERE table_name = 'tasks'");
    const names = cols.map((c) => c.column_name as string);
    expect(names).toContain("linked_with_id");
    expect(names).not.toContain("linked_id");
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(new URL("../src/db/migrations/005_link_tasks.sql", import.meta.url), "utf8");
    // Re-run the data part against a state shaped like the old one: both sub-task lists keep their rows and statuses.
    const { t, other } = await linkedPair();
    await ctx.db.unsafe("ALTER TABLE tasks ADD COLUMN linked_id integer");
    await ctx.db.unsafe("UPDATE tasks SET linked_id = $1 WHERE id IN ($1, $2)", [t.id, other.id]);
    await ctx.db.unsafe("ALTER TABLE tasks DROP COLUMN linked_with_id");
    await ctx.db.unsafe(sql);
    // The schema changed under the pool's prepared statements; the first query after it only re-prepares them.
    await list();
    expect(await value(ctx.db.unsafe("SELECT COUNT(*) FROM tasks WHERE twin_id IS NOT NULL"))).toBe(0);
    expect(await value(ctx.db.unsafe("SELECT COUNT(*) FROM tasks WHERE linked_with_id IS NOT NULL"))).toBe(0);
    expect(await subs(t.id)).toEqual(["A", "B"]);
    expect(await subs(other.id)).toEqual(["A", "B"]);
    expect(await get(t.id)).toMatchObject({ linkedWithId: null });
  });
});
