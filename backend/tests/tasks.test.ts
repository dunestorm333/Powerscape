import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type PhaseDTO, type PhaseListDTO, type ProjectListDTO, type TaskDTO } from "@powerscape/shared";
import { as, createPhase, createProject, createOutsider, createUser, setup, value, type TestContext } from "./helpers.js";
import type { TaskResultDTO } from "../src/services/taskService.js";

let ctx: TestContext;
let pid: number;
let general: number;

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  general = (await phases(pid)).phases[0]!.id;
});
afterEach(async () => {
  await ctx.app.close();
});

async function phases(projectId: number, cookie = ctx.admin): Promise<PhaseListDTO> {
  return (await as(ctx, cookie, { method: "GET", url: `/api/projects/${projectId}/phases` })).json() as PhaseListDTO;
}

async function phase(id: number): Promise<PhaseDTO> {
  return (await phases(pid)).phases.find((p) => p.id === id)!;
}

async function addTask(phaseId: number, extra: Record<string, unknown> = {}, cookie = ctx.admin, projectId = pid) {
  return as(ctx, cookie, {
    method: "POST",
    url: `/api/projects/${projectId}/tasks`,
    payload: { phaseId, title: "T", ...extra },
  });
}

async function mkTask(phaseId: number, extra: Record<string, unknown> = {}): Promise<TaskResultDTO> {
  const res = await addTask(phaseId, extra);
  if (res.statusCode !== 201) throw new Error(res.body);
  return res.json() as TaskResultDTO;
}

const patch = (id: number, payload: Record<string, unknown>, cookie = ctx.admin) =>
  as(ctx, cookie, { method: "PATCH", url: `/api/tasks/${id}`, payload });

describe("phases", () => {
  it("lists the project's General phase with its dates and progress", async () => {
    const list = await phases(pid);
    expect(list.phases).toHaveLength(1);
    expect(list.phases[0]).toMatchObject({ name: "General", startDate: "2030-01-07", endDate: "2030-03-29", orderIndex: 0 });
    expect(list.phases[0]!.progress).toEqual({ done: 0, total: 0, percent: null });
    expect(list.progress.percent).toBeNull();
  });

  it("creates unscheduled phases, renames and reorders them", async () => {
    const created = await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "Design" } });
    expect(created.statusCode).toBe(201);
    const design = created.json() as PhaseDTO;
    // A new phase waits for an owner or admin to schedule it.
    expect(design).toMatchObject({ startDate: null, endDate: null, orderIndex: 1, escalation: "on_track" });

    const renamed = await as(ctx, ctx.admin, { method: "PATCH", url: `/api/phases/${design.id}`, payload: { name: "Design 2", description: "d" } });
    expect(renamed.json()).toMatchObject({ name: "Design 2", description: "d" });

    const order = await as(ctx, ctx.admin, {
      method: "POST",
      url: `/api/projects/${pid}/phases/reorder`,
      payload: { phaseIds: [design.id, general] },
    });
    const reordered = (order.json() as PhaseListDTO).phases;
    expect(reordered.map((p) => p.id)).toEqual([design.id, general]);
    // Each phase keeps its own dates when the order changes.
    expect(reordered.map((p) => p.startDate)).toEqual([null, "2030-01-07"]);

    const bad = await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases/reorder`, payload: { phaseIds: [design.id] } });
    expect(bad.statusCode).toBe(400);
  });

  it("refuses dates on create, pointing to scheduling, and dates on the plain update", async () => {
    const create = (payload: object) => as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload });
    for (const dates of [{ startDate: "2030-02-04", endDate: "2030-02-15" }, { startDate: "2030-02-04" }, { endDate: "2030-02-15" }]) {
      const res = await create({ name: "X", ...dates });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: expect.stringContaining("schedule it") });
    }
    expect((await phases(pid)).phases).toHaveLength(1);
    expect((await patch2(general, { endDate: "2030-02-01" })).statusCode).toBe(400);
    expect((await patch2(general, { startDate: "2030-02-01" })).statusCode).toBe(400);
  });

  it("refuses to delete a phase with tasks unless they move; refuses the last phase", async () => {
    const other = ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "B" } })).json() as PhaseDTO).id;
    await mkTask(general);
    expect((await as(ctx, ctx.admin, { method: "DELETE", url: `/api/phases/${general}` })).statusCode).toBe(409);

    const moved = await as(ctx, ctx.admin, { method: "DELETE", url: `/api/phases/${general}?moveTasksTo=${other}` });
    expect(moved.statusCode).toBe(200);
    const list = await phases(pid);
    expect(list.phases.map((p) => p.id)).toEqual([other]);
    // The remaining phase keeps its own dates: still none.
    expect(list.phases[0]).toMatchObject({ startDate: null, endDate: null, orderIndex: 0 });
    expect(list.tasks[0]!.phaseId).toBe(other);

    expect((await as(ctx, ctx.admin, { method: "DELETE", url: `/api/phases/${other}` })).statusCode).toBe(409);
  });

  it("deletes an empty phase and undoes it", async () => {
    const other = ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "B" } })).json() as PhaseDTO).id;
    const del = await as(ctx, ctx.admin, { method: "DELETE", url: `/api/phases/${other}` });
    expect((await phases(pid)).phases).toHaveLength(1);
    const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${(del.json() as { batchId: string }).batchId}/undo` });
    expect(undo.statusCode).toBe(200);
    expect((await phases(pid)).phases.map((p) => p.id)).toEqual([general, other]);
  });

  it("won't undo a task delete into a phase id that now belongs to another project", async () => {
    const p2 = await createProject(ctx, ctx.admin, "Other", "2030-01-07", "2030-03-29");
    const post = (url: string, payload: object) => as(ctx, ctx.admin, { method: "POST", url, payload });
    const x = ((await post(`/api/projects/${pid}/phases`, { name: "X" })).json() as PhaseDTO).id;
    const t = await mkTask(x);
    const delTask = (await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${t.task.id}` })).json() as { batchId: string };
    expect((await as(ctx, ctx.admin, { method: "DELETE", url: `/api/phases/${x}` })).statusCode).toBe(200);
    // Ids aren't reused, but a restored row keeps its own: put another project's phase at x.
    await ctx.db`
      INSERT INTO project_phases (id, project_id, name, order_index, start_date, end_date)
      VALUES (${x}, ${p2}, 'Y', 1, '2030-04-01', '2030-04-12')`;
    const before = await phases(p2);
    const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${delTask.batchId}/undo` });
    expect(undo.statusCode).toBe(409);
    expect(await value(ctx.db.unsafe("SELECT COUNT(*) FROM tasks WHERE id = $1", [t.task.id]))).toBe(0);
    expect(await phases(p2)).toEqual(before);
  });

  it("undoes a delete that moved tasks, restoring the phase, its tasks and ends", async () => {
    const other = ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "B" } })).json() as PhaseDTO).id;
    const t = await mkTask(general);
    const del = await as(ctx, ctx.admin, { method: "DELETE", url: `/api/phases/${general}?moveTasksTo=${other}` });
    const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${(del.json() as { batchId: string }).batchId}/undo` });
    expect(undo.statusCode).toBe(200);
    const list = await phases(pid);
    expect(list.phases.map((p) => [p.id, p.startDate, p.endDate])).toEqual([
      [general, "2030-01-07", "2030-03-29"],
      [other, null, null],
    ]);
    expect(list.tasks[0]).toMatchObject({ id: t.task.id, phaseId: general });
  });

  it("enforces roles", async () => {
    const viewer = await createUser(ctx, "v@example.com");
    const editor = await createUser(ctx, "e@example.com");
    const outsider = await createOutsider(ctx, "o@example.com");
    for (const [u, role] of [[viewer, "viewer"], [editor, "editor"]] as const) {
      await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: u.id, role } });
    }
    expect((await phases(pid, viewer.cookie)).phases).toHaveLength(1);
    const post = (cookie: string) => as(ctx, cookie, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "N" } });
    expect((await post(viewer.cookie)).statusCode).toBe(403);
    // Adding a phase is for the owner and admins.
    expect((await post(editor.cookie)).statusCode).toBe(403);
    expect((await post(ctx.admin)).statusCode).toBe(201);
    expect((await post(outsider.cookie)).statusCode).toBe(404);
    expect((await as(ctx, outsider.cookie, { method: "GET", url: `/api/projects/${pid}/phases` })).statusCode).toBe(404);
    expect((await as(ctx, viewer.cookie, { method: "PATCH", url: `/api/phases/${general}`, payload: { name: "Z" } })).statusCode).toBe(403);
    expect((await as(ctx, outsider.cookie, { method: "PATCH", url: `/api/phases/${general}`, payload: { name: "Z" } })).statusCode).toBe(404);
    expect((await as(ctx, viewer.cookie, { method: "DELETE", url: `/api/phases/${general}` })).statusCode).toBe(403);

    const t = await mkTask(general);
    expect((await addTask(general, {}, viewer.cookie)).statusCode).toBe(403);
    expect((await addTask(general, {}, outsider.cookie)).statusCode).toBe(404);
    expect((await patch(t.task.id, { title: "x" }, viewer.cookie)).statusCode).toBe(403);
    expect((await patch(t.task.id, { title: "x" }, editor.cookie)).statusCode).toBe(200);
    expect((await as(ctx, viewer.cookie, { method: "DELETE", url: `/api/tasks/${t.task.id}` })).statusCode).toBe(403);
    expect((await as(ctx, viewer.cookie, { method: "GET", url: `/api/tasks/${t.task.id}` })).statusCode).toBe(200);
    expect((await as(ctx, outsider.cookie, { method: "GET", url: `/api/tasks/${t.task.id}` })).statusCode).toBe(404);
  });
});

function patch2(phaseId: number, payload: Record<string, unknown>) {
  return as(ctx, ctx.admin, { method: "PATCH", url: `/api/phases/${phaseId}`, payload });
}

describe("phase dates", () => {
  const post = (url: string, payload: object = {}) => as(ctx, ctx.admin, { method: "POST", url, payload });
  const newPhase = async (name = "B") => ((await post(`/api/projects/${pid}/phases`, { name })).json() as PhaseDTO).id;

  it("never move because of a task: adding, editing, moving and deleting tasks leave them alone", async () => {
    const other = await newPhase();
    const before = (await phases(pid)).phases.map((p) => [p.id, p.startDate, p.endDate]);
    const a = await mkTask(general, { reminderAt: "2031-01-01T09:00" });
    expect(a.phaseChanges).toEqual([]);
    expect(a.exceedsProjectEnd).toBe(false);
    await patch(a.task.id, { reminderAt: "2035-06-06T10:00", phaseId: other });
    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${a.task.id}` });
    expect((await phases(pid)).phases.map((p) => [p.id, p.startDate, p.endDate])).toEqual(before);
  });

  it("keeps an empty phase's dates", async () => {
    const other = await newPhase();
    const t = await mkTask(other);
    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${t.task.id}` });
    expect(await phase(other)).toMatchObject({ startDate: null, endDate: null });
  });

  it("flags a scheduled phase that ends after the project, and a task-free project start extension", async () => {
    const late = await newPhase("Late");
    expect((await post(`/api/phases/${late}/move`, { startDate: "2030-04-01", endDate: "2030-04-05" })).json()).toMatchObject({
      exceedsProjectEnd: true,
      projectStartChange: null,
    });
    const early = await newPhase("Early");
    expect((await post(`/api/phases/${early}/move`, { startDate: "2029-12-17", endDate: "2029-12-28" })).json()).toMatchObject({
      projectStartChange: { oldStart: "2030-01-07", newStart: "2029-12-17" },
    });
  });

  it("are restored by undo of scheduling, which leaves the phase unscheduled again", async () => {
    const early = await newPhase("Early");
    const scheduled = (await post(`/api/phases/${early}/move`, { startDate: "2029-12-17", endDate: "2029-12-28" })).json() as { batchId: string };
    const undo = await post(`/api/audit/batches/${scheduled.batchId}/undo`);
    expect(undo.statusCode).toBe(200);
    expect(await phase(early)).toMatchObject({ startDate: null, endDate: null });
    const project = ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}` })).json() as { project: { startDate: string } }).project;
    expect(project.startDate).toBe("2030-01-07");
  });

  it("the escalation level uses the phase's own dates", async () => {
    // A phase that ended long ago with an open task is overdue, whatever its tasks say.
    const past = await createProject(ctx, ctx.admin, "Past", "2026-01-05", "2026-01-30");
    const g = (await phases(past)).phases[0]!;
    expect(g.escalation).toBe("on_track"); // empty
    await addTask(g.id, {}, ctx.admin, past);
    expect((await phases(past)).phases[0]!.escalation).toBe("overdue");
    await as(ctx, ctx.admin, { method: "PATCH", url: `/api/tasks/${(await phases(past)).tasks[0]!.id}`, payload: { status: "done" } });
    expect((await phases(past)).phases[0]!.escalation).toBe("on_track");
  });
});

describe("tasks", () => {
  it("creates a task with defaults: owner is the caller, not pinned, not in the backlog", async () => {
    const r = await mkTask(general);
    expect(r.task).toMatchObject({ ownerId: 1, status: "todo", isPinned: false, isBacklog: false, orderIndex: 0, dueStatus: null });
    expect(r.task).not.toHaveProperty("slaStatus");
  });

  it("pins and unpins a task with the flag, keeping it where it is", async () => {
    const t = (await mkTask(general)).task;
    const pinned = ((await (await patch(t.id, { isPinned: true })).json()) as TaskResultDTO).task;
    expect(pinned.isPinned).toBe(true);
    const again = ((await (await patch(t.id, { title: "renamed" })).json()) as TaskResultDTO).task;
    expect(again.isPinned).toBe(true);
    const unpinned = ((await (await patch(t.id, { isPinned: false })).json()) as TaskResultDTO).task;
    expect(unpinned.isPinned).toBe(false);
  });

  it("won't pin a completed task, and completing a pinned task unpins it", async () => {
    const t = (await mkTask(general)).task;
    expect((await patch(t.id, { status: "done" })).statusCode).toBe(200);
    expect((await patch(t.id, { isPinned: true })).statusCode).toBe(400);
    expect((await patch(t.id, { status: "done", isPinned: true })).statusCode).toBe(400);
    // Reopened, it can be pinned again; completing it then clears the pin.
    await patch(t.id, { status: "todo" });
    expect(((await (await patch(t.id, { isPinned: true })).json()) as TaskResultDTO).task.isPinned).toBe(true);
    const done = ((await (await patch(t.id, { status: "done" })).json()) as TaskResultDTO).task;
    expect(done).toMatchObject({ status: "done", isPinned: false });
    // Pinning and starting a task in one patch is fine.
    const u = (await mkTask(general)).task;
    expect(((await (await patch(u.id, { status: "in_progress", isPinned: true })).json()) as TaskResultDTO).task.isPinned).toBe(true);
  });

  it("picks a task up for a member: pinned flag and the owner in one patch, undone together", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: bob.id, role: "editor" } });
    const t = (await mkTask(general)).task;
    const res = await as(ctx, bob.cookie, { method: "PATCH", url: `/api/tasks/${t.id}`, payload: { isPinned: true, ownerId: bob.id } });
    expect(res.statusCode).toBe(200);
    const picked = (res.json() as TaskResultDTO & { batchId: string }).task;
    expect(picked).toMatchObject({ isPinned: true, ownerId: bob.id });
    const batchId = (res.json() as { batchId: string }).batchId;
    await as(ctx, bob.cookie, { method: "POST", url: `/api/audit/batches/${batchId}/undo` });
    const back = (await ctx.db.unsafe("SELECT owner_id, is_pinned FROM tasks WHERE id = $1", [t.id]))[0];
    expect(back).toEqual({ owner_id: 1, is_pinned: false });
  });

  it("records completion when a task is done and clears it on reopen", async () => {
    const t = (await mkTask(general)).task;
    const done = ((await (await patch(t.id, { status: "done" })).json()) as TaskResultDTO).task;
    expect(done.completedAt).not.toBeNull();
    const reopened = ((await (await patch(t.id, { status: "in_progress" })).json()) as TaskResultDTO).task;
    expect(reopened.completedAt).toBeNull();
  });

  it("validates phase membership, owners, reminders and rejects dates", async () => {
    expect((await addTask(general, { startDate: "2030-01-07", dueDate: "2030-01-11" })).statusCode).toBe(400);
    expect((await addTask(general, { reminderAt: "2030-01-07" })).statusCode).toBe(400);
    expect((await addTask(general, { ownerId: 999 })).statusCode).toBe(400);
    const stranger = await createOutsider(ctx, "s@example.com");
    expect((await addTask(general, { ownerId: stranger.id })).statusCode).toBe(400);
    const p2 = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
    expect((await addTask(general, {}, ctx.admin, p2)).statusCode).toBe(400); // phase of another project
    expect((await addTask(9999)).statusCode).toBe(404);
    expect((await addTask(general, { isPinned: "yes" })).statusCode).toBe(400);

    const t = (await mkTask(general)).task;
    expect((await patch(t.id, { dueDate: "2030-01-04" })).statusCode).toBe(400);
    expect((await patch(t.id, { startDate: "2030-01-04" })).statusCode).toBe(400);
    expect((await patch(t.id, { phaseId: p2 })).statusCode).toBe(400);
    expect((await patch(9999, { title: "x" })).statusCode).toBe(404);
    expect((await patch(t.id, { status: "nope" })).statusCode).toBe(400);
    expect((await as(ctx, ctx.admin, { method: "DELETE", url: "/api/tasks/9999" })).statusCode).toBe(404);
  });

  it("selects an owner from project members and reassigns", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: bob.id, role: "editor" } });
    const t = (await mkTask(general, { ownerId: bob.id })).task;
    expect(t.ownerId).toBe(bob.id);
    const back = ((await (await patch(t.id, { ownerId: 1 })).json()) as TaskResultDTO).task;
    expect(back.ownerId).toBe(1);
  });

  it("orders tasks: append, reorder within a phase, move between phases", async () => {
    const other = ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "B" } })).json() as PhaseDTO).id;
    const a = (await mkTask(general)).task;
    const b = (await mkTask(general)).task;
    const c = (await mkTask(general)).task;
    const order = async (phaseId: number) =>
      (await phases(pid)).tasks.filter((t) => t.phaseId === phaseId).sort((x, y) => x.orderIndex - y.orderIndex).map((t) => t.id);
    expect(await order(general)).toEqual([a.id, b.id, c.id]);

    await patch(c.id, { orderIndex: 0 });
    expect(await order(general)).toEqual([c.id, a.id, b.id]);
    await patch(c.id, { orderIndex: 99 });
    expect(await order(general)).toEqual([a.id, b.id, c.id]);

    await patch(a.id, { phaseId: other, orderIndex: 0 });
    expect(await order(general)).toEqual([b.id, c.id]);
    expect(await order(other)).toEqual([a.id]);
    const all = (await phases(pid)).tasks;
    expect(all.filter((t) => t.phaseId === general).map((t) => t.orderIndex).sort()).toEqual([0, 1]);

    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${b.id}` });
    expect((await phases(pid)).tasks.find((t) => t.id === c.id)!.orderIndex).toBe(0);
  });

  it("reports progress per phase and rolls it up across the project", async () => {
    const other = await createPhase(ctx, ctx.admin, pid, "B", "2030-02-04", "2030-02-15");
    const ids: number[] = [];
    for (let i = 0; i < 10; i++) ids.push((await mkTask(general)).task.id);
    for (let i = 0; i < 10; i++) await mkTask(other);
    for (const id of ids.slice(0, 8)) await patch(id, { status: "done" });
    const otherTasks = (await phases(pid)).tasks.filter((t) => t.phaseId === other);
    for (const t of otherTasks.slice(0, 2)) await patch(t.id, { status: "done" });
    const list = await phases(pid);
    expect(list.phases.find((p) => p.id === general)!.progress).toEqual({ done: 8, total: 10, percent: 80 });
    expect(list.phases.find((p) => p.id === other)!.progress).toEqual({ done: 2, total: 10, percent: 20 });
    expect(list.progress).toEqual({ done: 10, total: 20, percent: 50 });
    // Reopening lowers it again; an extra task lowers it too.
    await patch(ids[0]!, { status: "todo" });
    await mkTask(general);
    expect((await phase(general)).progress).toEqual({ done: 7, total: 11, percent: 64 });
  });

  it("lists tasks per project and across projects with filters", async () => {
    const t1 = (await mkTask(general)).task;
    await mkTask(general);
    const alice = await createUser(ctx, "alice@example.com");
    const p2 = await createProject(ctx, alice.cookie, "Hers", "2030-01-07", "2030-03-29");
    const g2 = (await phases(p2, alice.cookie)).phases[0]!.id;
    await addTask(g2, {}, alice.cookie, p2);

    const mine = (await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}/tasks` })).json() as TaskDTO[];
    expect(mine).toHaveLength(2);
    // Alice sees every task of the workspace: hers, and the admin's on a project she isn't on.
    const aliceAll = (await as(ctx, alice.cookie, { method: "GET", url: "/api/tasks" })).json() as TaskDTO[];
    expect(aliceAll).toHaveLength(3);
    const adminOwned = (await as(ctx, ctx.admin, { method: "GET", url: "/api/tasks?ownerId=1" })).json() as TaskDTO[];
    expect(adminOwned).toHaveLength(2);
    const byProject = (await as(ctx, ctx.admin, { method: "GET", url: `/api/tasks?projectId=${pid}&ownerId=1` })).json() as TaskDTO[];
    expect(byProject.map((t) => t.id)).toEqual([t1.id, mine[1]!.id]);
    expect(((await as(ctx, alice.cookie, { method: "GET", url: `/api/tasks?projectId=${pid}` })).json() as TaskDTO[]).map((t) => t.id)).toEqual(mine.map((t) => t.id));
    const out = await createOutsider(ctx, "out@example.com");
    expect((await as(ctx, out.cookie, { method: "GET", url: `/api/tasks?projectId=${pid}` })).statusCode).toBe(404);
    expect((await as(ctx, ctx.admin, { method: "GET", url: "/api/tasks?due=overdue" })).json()).toEqual([]);
    expect((await as(ctx, ctx.admin, { method: "GET", url: "/api/tasks?projectId=0" })).statusCode).toBe(400);
  });

  it("audits task changes and undoes an update", async () => {
    const t = (await mkTask(general)).task;
    const edit = (await (await patch(t.id, { title: "New", isPinned: true })).json()) as TaskResultDTO;
    const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${edit.batchId}/undo` });
    expect(undo.statusCode).toBe(200);
    const got = (await as(ctx, ctx.admin, { method: "GET", url: `/api/tasks/${t.id}` })).json() as TaskDTO;
    expect(got).toMatchObject({ title: "T", isPinned: false });
    // Undoing the undo (redo) reapplies it.
    const redo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${(undo.json() as { batchId: string }).batchId}/undo` });
    expect(redo.statusCode).toBe(200);
    expect(((await as(ctx, ctx.admin, { method: "GET", url: `/api/tasks/${t.id}` })).json() as TaskDTO).title).toBe("New");
  });

  it("creates a project without phases; they are added manually", async () => {
    const res = await as(ctx, ctx.admin, {
      method: "POST",
      url: "/api/projects",
      payload: { name: "Gamma", startDate: "2030-05-06", predictedEndDate: "2030-06-28" },
    });
    expect(res.statusCode).toBe(201);
    const p2 = (res.json() as { id: number }).id;
    expect((await phases(p2)).phases).toHaveLength(0);

    const added = await as(ctx, ctx.admin, {
      method: "POST",
      url: `/api/projects/${p2}/phases`,
      payload: { name: "General" },
    });
    expect(added.statusCode).toBe(201);
    // The first phase is unscheduled too.
    expect((await phases(p2)).phases[0]).toMatchObject({ name: "General", startDate: null, endDate: null });
  });

  it("re-checks project access on undo and redo", async () => {
    const eve = await createUser(ctx, "eve@example.com");
    const member = (role: string) =>
      as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: eve.id, role } });
    await member("editor");
    const made = (await (await addTask(general, {}, eve.cookie)).json()) as TaskResultDTO;
    const edit = (await (await patch(made.task.id, { title: "Eve edit" }, eve.cookie)).json()) as TaskResultDTO;
    const undoUrl = (batch: string) => `/api/audit/batches/${batch}/undo`;

    // Redo path: eve undoes while still an editor, then loses access.
    const undone = await as(ctx, eve.cookie, { method: "POST", url: undoUrl(edit.batchId) });
    expect(undone.statusCode).toBe(200);
    await member("viewer");
    const redo = await as(ctx, eve.cookie, { method: "POST", url: undoUrl((undone.json() as { batchId: string }).batchId) });
    expect(redo.statusCode).toBe(403);
    expect(((await as(ctx, ctx.admin, { method: "GET", url: `/api/tasks/${made.task.id}` })).json() as TaskDTO).title).toBe("T");

    // Demoted: cannot undo her own create, and nothing is half-applied.
    const create = await as(ctx, eve.cookie, { method: "POST", url: undoUrl(made.batchId) });
    expect(create.statusCode).toBe(403);
    expect((await phases(pid)).tasks).toHaveLength(1);

    // Removed from the project: she can still read it as a member of its workspace, but not edit.
    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/projects/${pid}/members/${eve.id}` });
    expect((await as(ctx, eve.cookie, { method: "POST", url: undoUrl(made.batchId) })).statusCode).toBe(403);
    expect((await phases(pid)).tasks).toHaveLength(1);
  });
});

describe("sub-tasks", () => {
  const sub = async (parentId: number, extra: Record<string, unknown> = {}, phaseId = general) =>
    as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/tasks`, payload: { phaseId, title: "T", parentId, ...extra } });
  const all = async () => (await phases(pid)).tasks;

  it("a parent can only be completed when all its sub-tasks are done", async () => {
    const parent = (await mkTask(general)).task;
    const a = ((await (await sub(parent.id, { title: "A" })).json()) as TaskResultDTO).task;
    const b = ((await (await sub(parent.id, { title: "B" })).json()) as TaskResultDTO).task;
    const patch = (id: number, payload: Record<string, unknown>) => as(ctx, ctx.admin, { method: "PATCH", url: `/api/tasks/${id}`, payload });
    expect((await patch(parent.id, { status: "done" })).statusCode).toBe(400);
    await patch(a.id, { status: "done" });
    expect((await patch(parent.id, { status: "done" })).statusCode).toBe(400);
    await patch(b.id, { status: "done" });
    expect((await patch(parent.id, { status: "done" })).statusCode).toBe(200);
  });

  it("can be pinned, show in the Pinned list, and are unpinned when completed", async () => {
    const parent = (await mkTask(general)).task;
    const child = ((await (await sub(parent.id, { title: "Child" })).json()) as TaskResultDTO).task;
    const pinned = ((await (await patch(child.id, { isPinned: true })).json()) as TaskResultDTO).task;
    expect(pinned.isPinned).toBe(true);
    const list = (await as(ctx, ctx.admin, { method: "GET", url: "/api/tasks/pinned" })).json() as TaskDTO[];
    expect(list.map((t) => t.id)).toContain(child.id);
    const done = ((await (await patch(child.id, { status: "done" })).json()) as TaskResultDTO).task;
    expect(done).toMatchObject({ status: "done", isPinned: false });
    expect((await patch(child.id, { isPinned: true })).statusCode).toBe(400);
  });

  it("creates sub-tasks under a top-level task, in the parent's phase, one level deep", async () => {
    const parent = (await mkTask(general)).task;
    const res = await sub(parent.id, { title: "Child" });
    expect(res.statusCode).toBe(201);
    const child = ((res.json() as TaskResultDTO).task);
    expect(child).toMatchObject({ parentId: parent.id, phaseId: general, orderIndex: 0 });
    expect(parent.parentId).toBeNull();
    // A second sub-task is ordered after the first, and top-level order is untouched.
    expect(((await (await sub(parent.id)).json()) as TaskResultDTO).task.orderIndex).toBe(1);
    expect((await all()).find((t) => t.id === parent.id)!.orderIndex).toBe(0);

    // Not a third level, not another phase, not another project.
    expect((await sub(child.id)).statusCode).toBe(400);
    const other = ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "B" } })).json() as PhaseDTO).id;
    expect((await sub(parent.id, {}, other)).statusCode).toBe(400);
    const p2 = await createProject(ctx, ctx.admin, "Other", "2030-01-07", "2030-03-29");
    expect((await addTask(general, { parentId: parent.id }, ctx.admin, p2)).statusCode).toBe(400);
    expect((await sub(999999)).statusCode).toBe(404);
  });

  it("keeps a sub-task in its parent's phase; moving the parent moves its sub-tasks", async () => {
    const parent = (await mkTask(general)).task;
    const child = ((await (await sub(parent.id)).json()) as TaskResultDTO).task;
    const other = ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "B" } })).json() as PhaseDTO).id;
    expect((await patch(child.id, { phaseId: other })).statusCode).toBe(400);
    expect((await patch(parent.id, { phaseId: other })).statusCode).toBe(200);
    const tasks = await all();
    expect(tasks.find((t) => t.id === child.id)).toMatchObject({ phaseId: other, parentId: parent.id });
  });

  it("deleting a parent deletes its sub-tasks, and one undo restores them all", async () => {
    const parent = (await mkTask(general)).task;
    const c1 = ((await (await sub(parent.id, { title: "c1" })).json()) as TaskResultDTO).task;
    const c2 = ((await (await sub(parent.id, { title: "c2" })).json()) as TaskResultDTO).task;
    const del = (await (await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${parent.id}` })).json()) as { batchId: string };
    expect(await all()).toEqual([]);
    const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${del.batchId}/undo` });
    expect(undo.statusCode).toBe(200);
    expect((await all()).map((t) => [t.id, t.parentId]).sort()).toEqual([[parent.id, null], [c1.id, parent.id], [c2.id, parent.id]].sort());
  });

  describe("reopening a sub-task of a Done task", () => {
    const patch = (id: number, payload: Record<string, unknown>) => as(ctx, ctx.admin, { method: "PATCH", url: `/api/tasks/${id}`, payload });
    const status = async (id: number) => (await all()).find((t) => t.id === id)!.status;
    const doneParent = async () => {
      const parent = (await mkTask(general)).task;
      const a = ((await (await sub(parent.id, { title: "A", status: "done" })).json()) as TaskResultDTO).task;
      const b = ((await (await sub(parent.id, { title: "B", status: "done" })).json()) as TaskResultDTO).task;
      expect((await patch(parent.id, { status: "done" })).statusCode).toBe(200);
      return { parent, a, b };
    };

    it("unticking a sub-task sends the Done task back to Review, even if others stay done", async () => {
      const { parent, a, b } = await doneParent();
      expect((await patch(a.id, { status: "todo" })).statusCode).toBe(200);
      expect(await status(parent.id)).toBe("review");
      expect(await status(b.id)).toBe("done");
      expect((await all()).find((t) => t.id === parent.id)!.completedAt).toBeNull();
    });

    it("adding or duplicating an open sub-task does the same", async () => {
      const first = await doneParent();
      await sub(first.parent.id, { title: "New" });
      expect(await status(first.parent.id)).toBe("review");
      const second = await doneParent();
      expect((await as(ctx, ctx.admin, { method: "POST", url: `/api/tasks/${second.a.id}/duplicate` })).statusCode).toBe(201);
      expect(await status(second.parent.id)).toBe("review");
    });

    it("leaves a task that is not Done alone", async () => {
      const parent = (await mkTask(general)).task;
      const a = ((await (await sub(parent.id, { title: "A", status: "done" })).json()) as TaskResultDTO).task;
      await patch(parent.id, { status: "in_progress" });
      await patch(a.id, { status: "todo" });
      expect(await status(parent.id)).toBe("in_progress");
    });

    it("undoes the sub-task and the revert together", async () => {
      const { parent, a } = await doneParent();
      const { batchId } = (await patch(a.id, { status: "todo" })).json() as TaskResultDTO;
      const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${batchId}/undo` });
      expect(undo.statusCode).toBe(200);
      expect(await status(a.id)).toBe("done");
      expect(await status(parent.id)).toBe("done");
    });
  });

  it("deleting a sub-task leaves its siblings in order", async () => {
    const parent = (await mkTask(general)).task;
    const c1 = ((await (await sub(parent.id)).json()) as TaskResultDTO).task;
    const c2 = ((await (await sub(parent.id)).json()) as TaskResultDTO).task;
    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${c1.id}` });
    expect((await all()).find((t) => t.id === c2.id)!.orderIndex).toBe(0);
  });

  it("sub-tasks have no reminder or dates, are only To do or Done, and count toward progress", async () => {
    const parent = (await mkTask(general, { reminderAt: "2030-01-11T09:00" })).task;
    const res = await sub(parent.id, { title: "Child", status: "done" });
    expect(res.statusCode).toBe(201);
    const child = (res.json() as TaskResultDTO).task;
    expect(child).toMatchObject({ reminderAt: null, dueStatus: null, parentId: parent.id });
    expect(child).not.toHaveProperty("startDate");
    expect(child).not.toHaveProperty("dueDate");
    expect(await phase(general)).toMatchObject({ progress: { done: 1, total: 2 } });

    expect((await sub(parent.id, { reminderAt: "2030-01-11T09:00" })).statusCode).toBe(400);
    expect((await sub(parent.id, { startDate: "2030-02-01" })).statusCode).toBe(400);
    expect((await patch(child.id, { reminderAt: "2030-01-30T09:00" })).statusCode).toBe(400);
    expect((await patch(child.id, { dueDate: "2030-01-30" })).statusCode).toBe(400);
    expect((await patch(child.id, { status: "in_progress" })).statusCode).toBe(400);
    expect((await sub(parent.id, { status: "review" })).statusCode).toBe(400);
    expect((await patch(child.id, { status: "todo" })).statusCode).toBe(200);
    // Changing the parent's reminder leaves the sub-task alone.
    await patch(parent.id, { reminderAt: "2030-01-18T09:00" });
    expect((await all()).find((t) => t.id === child.id)).toMatchObject({ reminderAt: null });
  });
});

describe("project start follows its earliest phase", () => {
  const project = async () =>
    ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}` })).json() as { project: { startDate: string; predictedEndDate: string } }).project;
  const movePhase = (id: number, payload: object) => as(ctx, ctx.admin, { method: "POST", url: `/api/phases/${id}/move`, payload });

  it("moves earlier when a phase starts before it", async () => {
    const edit = (await movePhase(general, { startDate: "2029-12-20" })).json() as { projectStartChange: unknown };
    expect(edit.projectStartChange).toEqual({ oldStart: "2030-01-07", newStart: "2029-12-20" });
    expect(await project()).toMatchObject({ startDate: "2029-12-20", predictedEndDate: "2030-03-29" });
    // Moving it back later does not shrink the project.
    const later = (await movePhase(general, { startDate: "2030-01-08" })).json() as { projectStartChange: unknown };
    expect(later.projectStartChange).toBeNull();
    expect((await project()).startDate).toBe("2029-12-20");
  });

  it("is restored by undo and reapplied by redo", async () => {
    const edit = (await movePhase(general, { startDate: "2029-12-20" })).json() as { batchId: string };
    const undone = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${edit.batchId}/undo` });
    expect(undone.statusCode).toBe(200);
    expect((await project()).startDate).toBe("2030-01-07");
    const redo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${(undone.json() as { batchId: string }).batchId}/undo` });
    expect(redo.statusCode).toBe(200);
    expect((await project()).startDate).toBe("2029-12-20");
  });
});

describe("roadmap progress roll-up", () => {
  it("includes each project's done ÷ all tasks across its phases in the project list, for viewers too", async () => {
    const design = { id: await createPhase(ctx, ctx.admin, pid, "Design", "2030-02-04", "2030-02-15") };
    const a = await mkTask(general);
    await mkTask(general);
    const c = await mkTask(design.id);
    await mkTask(design.id);
    expect((await patch(a.task.id, { status: "done" })).statusCode).toBe(200);
    expect((await patch(c.task.id, { status: "done" })).statusCode).toBe(200);
    const empty = await createProject(ctx, ctx.admin, "Empty", "2030-01-07", "2030-02-01");

    const viewer = await createUser(ctx, "vera@example.com");
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: viewer.id, role: "viewer" } });

    const adminList = (await as(ctx, ctx.admin, { method: "GET", url: "/api/projects" })).json() as ProjectListDTO;
    expect(adminList.projects.find((p) => p.id === pid)!.progress).toEqual({ done: 2, total: 4, percent: 50 });
    expect(adminList.projects.find((p) => p.id === empty)!.progress).toEqual({ done: 0, total: 0, percent: null });

    const viewerList = (await as(ctx, viewer.cookie, { method: "GET", url: "/api/projects" })).json() as ProjectListDTO;
    expect(viewerList.projects.map((p) => p.id)).toEqual([pid, empty]);
    expect(viewerList.projects[0]!.progress).toEqual({ done: 2, total: 4, percent: 50 });
  });
});
