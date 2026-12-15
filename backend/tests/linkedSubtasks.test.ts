import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { BacklogDTO, LinkCandidateDTO, PhaseDTO, PhaseListDTO, ProjectDetailDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, createOutsider, createUser, setup, value, type TestContext } from "./helpers.js";
import type { LinkResultDTO } from "../src/services/linkedSubtasksService.js";
import type { TaskResultDTO } from "../src/services/taskService.js";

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
  outsider = await createOutsider(ctx, "outsider@example.com");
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

  it("searches by title (case-insensitive, literal wildcards) and drops tasks already linked to a root", async () => {
    const { t, other } = await pair();
    await mk({ title: "Design review" });
    await mk({ title: "100% done" });
    expect((await candidates(t.id, "DESIGN")).map((x) => x.title)).toEqual(["Design review"]);
    expect((await candidates(t.id, "%")).map((x) => x.title)).toEqual(["100% done"]);
    expect((await candidates(t.id, "zzz")).length).toBe(0);
    const third = await mk({ title: "Third" });
    await link(other.id, third.id);
    // "Other" is now a root, which takes more links; "Third" is linked to it.
    expect((await candidates(t.id)).map((x) => x.id)).toContain(other.id);
    expect((await candidates(t.id)).map((x) => x.id)).not.toContain(third.id);
  });

  it("is scoped to Personal Board and to the backlog", async () => {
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
    // The task that links is the root.
    expect(body.task).toMatchObject({ id: x.id, linkRootId: x.id, linkedIds: [y.id] });
    expect(body.partners).toEqual([expect.objectContaining({ id: y.id, linkRootId: x.id, linkedIds: [x.id] })]);
    expect(await names()).toEqual(["X", "Y"]);
    expect(await get(x.id)).toMatchObject({ status: "in_progress", linkRootId: x.id, linkedIds: [y.id] });
    expect(await get(y.id)).toMatchObject({ status: "todo", linkRootId: x.id, linkedIds: [x.id] });
    expect(await twins()).toBe(0);
  });

  it("copies this task's sub-tasks to a target without any (To do there), and takes the target's when only it has them", async () => {
    const { t, a, other } = await pair();
    await req("PATCH", `/api/tasks/${a.id}`, { status: "done" });
    await link(t.id, other.id);
    expect((await kids(other.id)).map((k) => [k.title, k.status])).toEqual([["A", "todo"], ["B", "todo"]]);
    expect((await kids(t.id)).map((k) => [k.title, k.status])).toEqual([["A", "done"], ["B", "todo"]]);
    expect(await twins()).toBe(2);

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
    expect(await twins()).toBe(4);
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
    expect(await get(m.t.id)).toMatchObject({ linkRootId: m.t.id, linkedIds: [m.other.id] });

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
    expect(await get(s.t.id)).toMatchObject({ linkRootId: null, linkedIds: [] });
  });

  it("records the joining task's link to the root in the batch", async () => {
    const { t, other, batchId } = await linkedPair();
    const rows = await ctx.db.unsafe("SELECT entity_id, new_values FROM audit_log WHERE batch_id = $1 AND entity_type = 'task'", [batchId]);
    const joined = rows.find((r) => r.entity_id === other.id && (r.new_values as { linked_with_id: number | null }).linked_with_id !== null)!;
    expect((joined.new_values as { linked_with_id: number }).linked_with_id).toBe(t.id);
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
    // Only the root takes more links.
    const third = await mk({ title: "Third" });
    expect((await link(third.id, other.id)).json()).toMatchObject({ error: expect.stringContaining("link to “Top” instead") });
    expect((await link(other.id, third.id)).statusCode).toBe(400);
    expect((await link(other.id, t.id)).statusCode).toBe(400);
    expect((await link(t.id, other.id)).statusCode).toBe(400);
    expect((await link(t.id, third.id)).statusCode).toBe(200);
  });

  it("works on the Personal Board and in the backlog", async () => {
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
    expect(bl.tasks.find((x) => x.id === b1)).toMatchObject({ linkRootId: b1, linkedIds: [b2] });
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
    expect(copy.linkRootId).toBeNull();
    expect(await get(t.id)).toMatchObject({ linkRootId: t.id, linkedIds: [other.id] });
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
    expect(await get(t.id)).toMatchObject({ linkRootId: t.id, linkedIds: [other.id] });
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
    expect(body.task).toMatchObject({ id: other.id, linkRootId: null, linkedIds: [] });
    expect(body.partners).toEqual([expect.objectContaining({ id: t.id, linkRootId: null, linkedIds: [] })]);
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
    expect(await get(fresh.t.id)).toMatchObject({ linkRootId: fresh.t.id, linkedIds: [fresh.other.id] });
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
    expect(await get(other.id)).toMatchObject({ linkRootId: null, linkedIds: [] });
    expect(await subs(other.id)).toEqual(["A", "B"]);
    expect(await twins()).toBe(0);
    expect((await undo(del.batchId)).statusCode).toBe(200);
    expect(await get(other.id)).toMatchObject({ linkRootId: t.id });
    expect(await get(t.id)).toMatchObject({ linkRootId: t.id, linkedIds: [other.id] });
    expect(await subs(t.id)).toEqual(["A", "B"]);
    expect(await twins()).toBe(2);
  });

  it("moving a linked task to the board, the backlog or the roadmap unlinks it; the other stays", async () => {
    const { t, other } = await linkedPair();
    const toBoard = await req("POST", `/api/tasks/${t.id}/move-to-board`, {});
    expect(toBoard.statusCode).toBe(200);
    expect(await get(other.id)).toMatchObject({ linkRootId: null, linkedIds: [] });
    expect(await subs(other.id)).toEqual(["A", "B"]);
    expect(await linkedCount()).toBe(0);
    expect(await twins()).toBe(0);
    const board = (await req("GET", "/api/personal-project")).json() as ProjectDetailDTO;
    expect((await list(board.project.id)).tasks.find((x) => x.id === t.id)).toMatchObject({ linkRootId: null, linkedIds: [] });
    expect((await undo((toBoard.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(await get(other.id)).toMatchObject({ linkRootId: t.id });
    expect(await twins()).toBe(2);

    const toBacklog = await req("POST", `/api/tasks/${other.id}/move-to-backlog`);
    expect(toBacklog.statusCode).toBe(200);
    expect(await get(t.id)).toMatchObject({ linkRootId: null, linkedIds: [] });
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
    expect((await list(board.project.id)).tasks.find((x) => x.id === m2.id)).toMatchObject({ linkRootId: null, linkedIds: [] });
    expect(await get(m1.id)).toMatchObject({ linkRootId: null, linkedIds: [] });
  });
});

describe("link groups", () => {
  /** "Top" (sub-tasks A and B) linked as root to "Other" and "Third". */
  async function group() {
    const p = await linkedPair();
    const third = await mk({ title: "Third" });
    const res = await link(p.t.id, third.id);
    if (res.statusCode !== 200) throw new Error(res.body);
    return { ...p, third, batchId: (res.json() as LinkResultDTO).batchId };
  }

  it("a root links to any number of tasks, which all share its list", async () => {
    const { t, other, third } = await group();
    expect(await get(t.id)).toMatchObject({ linkRootId: t.id, linkedIds: [other.id, third.id] });
    expect(await get(other.id)).toMatchObject({ linkRootId: t.id, linkedIds: [t.id, third.id] });
    expect(await get(third.id)).toMatchObject({ linkRootId: t.id, linkedIds: [t.id, other.id] });
    for (const id of [t.id, other.id, third.id]) expect(await subs(id)).toEqual(["A", "B"]);
    expect(await twins()).toBe(4); // two mirrors on each member, pointing at the root's
    expect(await linkedCount()).toBe(2);
  });

  it("an unlinked task joins a group by linking to its root, which stays the root", async () => {
    const { t, other } = await linkedPair();
    const joiner = await mk({ title: "Joiner" });
    const res = await link(joiner.id, t.id);
    expect(res.statusCode).toBe(200);
    const body = res.json() as LinkResultDTO;
    expect(body.task).toMatchObject({ id: joiner.id, linkRootId: t.id });
    expect(body.partners.map((p) => p.id).sort()).toEqual([t.id, other.id].sort());
    expect(await get(t.id)).toMatchObject({ linkRootId: t.id, linkedIds: [other.id, joiner.id] });
    expect(await subs(joiner.id)).toEqual(["A", "B"]);
  });

  it("edits, additions, reorders and deletions mirror across the whole group from any card", async () => {
    const { t, other, third, a, b } = await group();
    await mk({ title: "C", parentId: third.id }); // added on a member
    for (const id of [t.id, other.id, third.id]) expect(await subs(id)).toEqual(["A", "B", "C"]);
    const otherC = (await kids(other.id))[2]!;
    await req("PATCH", `/api/tasks/${otherC.id}`, { title: "C2", status: "done" });
    for (const id of [t.id, other.id, third.id]) expect(await subs(id)).toEqual(["A", "B", "C2"]);
    expect((await kids(t.id))[2]!.status).toBe("todo");
    await req("PATCH", `/api/tasks/${b.id}`, { orderIndex: 0 });
    for (const id of [t.id, other.id, third.id]) expect(await subs(id)).toEqual(["B", "A", "C2"]);
    expect((await req("POST", `/api/tasks/${(await kids(third.id))[1]!.id}/duplicate`)).statusCode).toBe(201);
    for (const id of [t.id, other.id, third.id]) expect(await subs(id)).toEqual(["B", "A", "A (copy)", "C2"]);
    const del = (await (await req("DELETE", `/api/tasks/${a.id}`)).json()) as { batchId: string };
    for (const id of [t.id, other.id, third.id]) expect(await subs(id)).toEqual(["B", "A (copy)", "C2"]);
    expect((await undo(del.batchId)).statusCode).toBe(200);
    for (const id of [t.id, other.id, third.id]) expect(await subs(id)).toEqual(["B", "A", "A (copy)", "C2"]);
    // Every mirror points at the root's sub-task.
    const heads = new Set((await kids(t.id)).map((k) => k.id));
    const pointers = await ctx.db.unsafe("SELECT twin_id FROM tasks WHERE twin_id IS NOT NULL");
    expect(pointers.length).toBe(8);
    expect(pointers.every((r) => heads.has(r.twin_id as number))).toBe(true);
  });

  it("only the root takes more links; two groups never merge", async () => {
    const { t, other } = await linkedPair();
    const x = await mk({ title: "X" });
    const y = await mk({ title: "Y" });
    await link(x.id, y.id);
    expect((await link(t.id, x.id)).statusCode).toBe(400); // both roots
    expect((await link(x.id, t.id)).statusCode).toBe(400);
    expect((await link(other.id, await mk({ title: "Z" }).then((z) => z.id))).json()).toMatchObject({
      error: expect.stringContaining("only “Top” can be linked"),
    });
  });

  it("candidates: roots are offered to an unlinked task, not to another root; a member gets none", async () => {
    const { t, other } = await linkedPair();
    const loner = await mk({ title: "Loner" });
    const x = await mk({ title: "X" });
    const y = await mk({ title: "Y" });
    await link(x.id, y.id);
    const forLoner = await candidates(loner.id);
    expect(forLoner.map((c) => c.id)).toEqual([t.id, x.id]);
    expect(forLoner[0]).toMatchObject({ linkedCount: 1 });
    expect((await candidates(t.id)).map((c) => c.id)).toEqual([loner.id]);
    expect(await candidates(other.id)).toEqual([]);
  });

  it("Merge into a group: the newcomer's sub-tasks come first on every card; the conflict names the tasks sharing the list", async () => {
    const { t, other } = await group();
    const n = await mk({ title: "New" });
    await mk({ title: "N1", parentId: n.id });
    const conflict = await link(n.id, t.id);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toMatchObject({ details: { targetSharedWith: ["Other", "Third"] } });
    expect((await link(n.id, t.id, "merge")).statusCode).toBe(200);
    for (const id of [t.id, other.id, n.id]) expect(await subs(id)).toEqual(["N1", "A", "B"]);
    expect(await get(n.id)).toMatchObject({ linkRootId: t.id });
    expect((await kids(n.id))[0]!.status).toBe("todo");
  });

  it("Overwrite into a group replaces the list on every card that shares it", async () => {
    const { t, other, third } = await group();
    const n = await mk({ title: "New" });
    await mk({ title: "N1", parentId: n.id });
    const res = await link(n.id, t.id, "overwrite");
    expect(res.statusCode).toBe(200);
    for (const id of [t.id, other.id, third.id, n.id]) expect(await subs(id)).toEqual(["N1"]);
    expect(await value(ctx.db.unsafe("SELECT COUNT(*) FROM tasks WHERE title IN ('A','B')"))).toBe(0);
    expect((await undo((res.json() as LinkResultDTO).batchId)).statusCode).toBe(200);
    for (const id of [t.id, other.id, third.id]) expect(await subs(id)).toEqual(["A", "B"]);
    expect(await subs(n.id)).toEqual(["N1"]);
    expect(await get(n.id)).toMatchObject({ linkRootId: null });
  });

  it("unlinking a member leaves the rest linked; unlinking the root dissolves the group; undo restores it", async () => {
    const { t, other, third } = await group();
    const left = (await (await unlink(third.id)).json()) as LinkResultDTO;
    expect(left.partners.map((p) => p.id)).toEqual([t.id]);
    expect(await get(third.id)).toMatchObject({ linkRootId: null, linkedIds: [] });
    expect(await get(t.id)).toMatchObject({ linkRootId: t.id, linkedIds: [other.id] });
    expect(await subs(third.id)).toEqual(["A", "B"]);
    await mk({ title: "C", parentId: t.id });
    expect(await subs(third.id)).toEqual(["A", "B"]);
    expect(await subs(other.id)).toEqual(["A", "B", "C"]);

    await link(t.id, third.id, "merge");
    const dissolved = await unlink(t.id);
    expect(dissolved.statusCode).toBe(200);
    expect((dissolved.json() as LinkResultDTO).partners.map((p) => p.id)).toEqual([other.id, third.id]);
    expect(await linkedCount()).toBe(0);
    expect(await twins()).toBe(0);
    for (const id of [t.id, other.id, third.id]) expect(await get(id)).toMatchObject({ linkRootId: null });
    expect((await undo((dissolved.json() as LinkResultDTO).batchId)).statusCode).toBe(200);
    expect(await get(t.id)).toMatchObject({ linkRootId: t.id, linkedIds: [other.id, third.id] });
  });

  it("deleting a member leaves the rest linked; deleting the root dissolves the group", async () => {
    const { t, other, third } = await group();
    await req("DELETE", `/api/tasks/${third.id}`);
    expect(await get(other.id)).toMatchObject({ linkRootId: t.id, linkedIds: [t.id] });
    const del = (await (await req("DELETE", `/api/tasks/${t.id}`)).json()) as { batchId: string };
    expect(await get(other.id)).toMatchObject({ linkRootId: null, linkedIds: [] });
    expect(await subs(other.id)).toEqual(["A", "B"]);
    expect((await undo(del.batchId)).statusCode).toBe(200);
    expect(await get(other.id)).toMatchObject({ linkRootId: t.id });
  });

  it("archiving a phase keeps a group archived whole, and unlinks a group split by it", async () => {
    const second = await mkPhase("Second");
    const { t, other, third } = await group();
    await req("PATCH", `/api/tasks/${third.id}`, { phaseId: second });
    expect((await req("POST", `/api/phases/${second}/archive`)).statusCode).toBeLessThan(300);
    expect(await get(t.id)).toMatchObject({ linkRootId: t.id, linkedIds: [other.id] });
    const archivedThird = await ctx.db.unsafe("SELECT linked_with_id FROM tasks WHERE id = $1", [third.id]);
    expect(archivedThird[0]!.linked_with_id).toBeNull();
  });
});

describe("migration 039: pairs become groups", () => {
  const migrate039 = async () => {
    const sql = readFileSync(fileURLToPath(new URL("../src/db/migrations/039_link_groups.sql", import.meta.url)), "utf8");
    await ctx.db.begin((tx) => tx.unsafe(sql));
  };
  /** Rewrites a linked pair to the old symmetric shape: both cards and both mirrors point at each other. */
  const asOldPair = async (rootId: number, memberId: number) => {
    await ctx.db.unsafe("UPDATE tasks SET linked_with_id = $2 WHERE id = $1", [rootId, memberId]);
    await ctx.db.unsafe(
      "UPDATE tasks h SET twin_id = m.id FROM tasks m WHERE m.twin_id = h.id AND h.parent_id = $1 AND m.parent_id = $2",
      [rootId, memberId],
    );
  };

  it("makes the task that started the link the root, keeping the shared list working", async () => {
    // "Other" started this link (its row was written first), so it should become the root again.
    const { t, other } = await pair();
    await link(other.id, t.id);
    await asOldPair(other.id, t.id);
    await ctx.db.unsafe(
      `INSERT INTO audit_log (user_id, batch_id, action, entity_type, entity_id, old_values, new_values)
       VALUES (1, 'old', 'task_updated', 'task', $1, '{"linked_with_id": null}', jsonb_build_object('linked_with_id', $2::int)),
              (1, 'old', 'task_updated', 'task', $2, '{"linked_with_id": null}', jsonb_build_object('linked_with_id', $1::int))`,
      [other.id, t.id],
    );
    expect(await twins()).toBe(4);
    await migrate039();
    expect(await get(other.id)).toMatchObject({ linkRootId: other.id, linkedIds: [t.id] });
    expect(await get(t.id)).toMatchObject({ linkRootId: other.id });
    expect(await twins()).toBe(2);
    await mk({ title: "C", parentId: t.id });
    expect(await subs(other.id)).toEqual(["A", "B", "C"]);
  });

  it("falls back to the older task without history", async () => {
    const { t, other } = await pair();
    await link(other.id, t.id);
    await asOldPair(other.id, t.id);
    await ctx.db.unsafe("DELETE FROM audit_log");
    await migrate039();
    expect(await get(t.id)).toMatchObject({ linkRootId: t.id, linkedIds: [other.id] });
    expect(await get(other.id)).toMatchObject({ linkRootId: t.id });
    expect(await twins()).toBe(2);
    const heads = new Set((await kids(t.id)).map((k) => k.id));
    const pointers = await ctx.db.unsafe("SELECT twin_id FROM tasks WHERE twin_id IS NOT NULL");
    expect(pointers.every((r) => heads.has(r.twin_id as number))).toBe(true);
  });
});
