import { recomputeAllPhaseDates } from "../src/services/phaseSchedule.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type PhaseDTO, type PhaseListDTO, type ProjectListDTO, type TaskDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";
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

async function addTask(phaseId: number, startDate: string, dueDate: string, extra: Record<string, unknown> = {}, cookie = ctx.admin, projectId = pid) {
  return as(ctx, cookie, {
    method: "POST",
    url: `/api/projects/${projectId}/tasks`,
    payload: { phaseId, title: "T", startDate, dueDate, ...extra },
  });
}

async function mkTask(phaseId: number, startDate: string, dueDate: string, extra: Record<string, unknown> = {}): Promise<TaskResultDTO> {
  const res = await addTask(phaseId, startDate, dueDate, extra);
  if (res.statusCode !== 201) throw new Error(res.body);
  return res.json() as TaskResultDTO;
}

const patch = (id: number, payload: Record<string, unknown>, cookie = ctx.admin) =>
  as(ctx, cookie, { method: "PATCH", url: `/api/tasks/${id}`, payload });

describe("phases", () => {
  it("creates a General phase with every new project", async () => {
    const list = await phases(pid);
    expect(list.phases).toHaveLength(1);
    expect(list.phases[0]).toMatchObject({ name: "General", startDate: "2030-01-07", endDate: null, orderIndex: 0 });
    expect(list.phases[0]!.progress).toEqual({ done: 0, total: 0, percent: null });
    expect(list.progress.percent).toBeNull();
  });

  it("creates, renames and reorders phases; each starts after the previous one ends", async () => {
    const created = await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "Design" } });
    expect(created.statusCode).toBe(201);
    const design = created.json() as PhaseDTO;
    // General is empty, so it ends on its start and Design starts the same day.
    expect(design).toMatchObject({ startDate: "2030-01-07", orderIndex: 1, endDate: null });

    const renamed = await as(ctx, ctx.admin, { method: "PATCH", url: `/api/phases/${design.id}`, payload: { name: "Design 2", description: "d" } });
    expect(renamed.json()).toMatchObject({ name: "Design 2", description: "d" });

    const order = await as(ctx, ctx.admin, {
      method: "POST",
      url: `/api/projects/${pid}/phases/reorder`,
      payload: { phaseIds: [design.id, general] },
    });
    const reordered = (order.json() as PhaseListDTO).phases;
    expect(reordered.map((p) => p.id)).toEqual([design.id, general]);
    // The new first phase takes the project start; General follows it.
    expect(reordered.map((p) => p.startDate)).toEqual(["2030-01-07", "2030-01-07"]);

    const bad = await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases/reorder`, payload: { phaseIds: [design.id] } });
    expect(bad.statusCode).toBe(400);
  });

  it("rejects an endDate or a start date change", async () => {
    const create = await as(ctx, ctx.admin, {
      method: "POST",
      url: `/api/projects/${pid}/phases`,
      payload: { name: "X", endDate: "2030-02-01" },
    });
    expect(create.statusCode).toBe(400);
    expect((await patch2(general, { endDate: "2030-02-01" })).statusCode).toBe(400);
    expect((await patch2(general, { startDate: "2030-02-01" })).statusCode).toBe(400);
  });

  it("refuses to delete a phase with tasks unless they move; refuses the last phase", async () => {
    const other = ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "B" } })).json() as PhaseDTO).id;
    await mkTask(general, "2030-01-07", "2030-01-18");
    expect((await as(ctx, ctx.admin, { method: "DELETE", url: `/api/phases/${general}` })).statusCode).toBe(409);

    const moved = await as(ctx, ctx.admin, { method: "DELETE", url: `/api/phases/${general}?moveTasksTo=${other}` });
    expect(moved.statusCode).toBe(200);
    const list = await phases(pid);
    expect(list.phases.map((p) => p.id)).toEqual([other]);
    expect(list.phases[0]).toMatchObject({ endDate: "2030-01-18", orderIndex: 0 });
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
    const t = await mkTask(x, "2030-01-08", "2030-01-18");
    const delTask = (await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${t.task.id}` })).json() as { batchId: string };
    expect((await as(ctx, ctx.admin, { method: "DELETE", url: `/api/phases/${x}` })).statusCode).toBe(200);
    // SQLite reuses the highest id once it is deleted: the new phase in the other project gets x.
    const y = ((await post(`/api/projects/${p2}/phases`, { name: "Y" })).json() as PhaseDTO).id;
    expect(y).toBe(x);
    const before = await phases(p2);
    const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${delTask.batchId}/undo` });
    expect(undo.statusCode).toBe(409);
    expect(ctx.db.prepare("SELECT COUNT(*) FROM tasks WHERE id = ?").pluck().get(t.task.id)).toBe(0);
    expect(await phases(p2)).toEqual(before);
  });

  it("undoes a delete that moved tasks, restoring the phase, its tasks and ends", async () => {
    const other = ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "B" } })).json() as PhaseDTO).id;
    const t = await mkTask(general, "2030-01-07", "2030-01-18");
    const del = await as(ctx, ctx.admin, { method: "DELETE", url: `/api/phases/${general}?moveTasksTo=${other}` });
    const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${(del.json() as { batchId: string }).batchId}/undo` });
    expect(undo.statusCode).toBe(200);
    const list = await phases(pid);
    expect(list.phases.map((p) => [p.id, p.endDate])).toEqual([
      [general, "2030-01-18"],
      [other, null],
    ]);
    expect(list.tasks[0]).toMatchObject({ id: t.task.id, phaseId: general });
  });

  it("enforces roles", async () => {
    const viewer = await createUser(ctx, "v@example.com");
    const editor = await createUser(ctx, "e@example.com");
    const outsider = await createUser(ctx, "o@example.com");
    for (const [u, role] of [[viewer, "viewer"], [editor, "editor"]] as const) {
      await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: u.id, role } });
    }
    expect((await phases(pid, viewer.cookie)).phases).toHaveLength(1);
    const post = (cookie: string) => as(ctx, cookie, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "N" } });
    expect((await post(viewer.cookie)).statusCode).toBe(403);
    expect((await post(editor.cookie)).statusCode).toBe(201);
    expect((await post(outsider.cookie)).statusCode).toBe(404);
    expect((await as(ctx, outsider.cookie, { method: "GET", url: `/api/projects/${pid}/phases` })).statusCode).toBe(404);
    expect((await as(ctx, viewer.cookie, { method: "PATCH", url: `/api/phases/${general}`, payload: { name: "Z" } })).statusCode).toBe(403);
    expect((await as(ctx, outsider.cookie, { method: "PATCH", url: `/api/phases/${general}`, payload: { name: "Z" } })).statusCode).toBe(404);
    expect((await as(ctx, viewer.cookie, { method: "DELETE", url: `/api/phases/${general}` })).statusCode).toBe(403);

    const t = await mkTask(general, "2030-01-07", "2030-01-11");
    expect((await addTask(general, "2030-01-07", "2030-01-11", {}, viewer.cookie)).statusCode).toBe(403);
    expect((await addTask(general, "2030-01-07", "2030-01-11", {}, outsider.cookie)).statusCode).toBe(404);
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

describe("phase end follows the last task", () => {
  it("is null for an empty phase and tracks the latest due date as tasks are added", async () => {
    expect((await phase(general)).endDate).toBeNull();
    const a = await mkTask(general, "2030-01-07", "2030-01-18");
    expect(a.phases[0]!.endDate).toBe("2030-01-18");
    await mkTask(general, "2030-01-07", "2030-01-11");
    expect((await phase(general)).endDate).toBe("2030-01-18");
    const c = await mkTask(general, "2030-01-14", "2030-02-01");
    expect(c.phases[0]!.endDate).toBe("2030-02-01");
    expect(c.exceedsProjectEnd).toBe(false);
  });

  it("moves with a due date edit, up and down", async () => {
    const a = await mkTask(general, "2030-01-07", "2030-01-18");
    await patch(a.task.id, { dueDate: "2030-02-08" });
    expect((await phase(general)).endDate).toBe("2030-02-08");
    await patch(a.task.id, { dueDate: "2030-01-10" });
    expect((await phase(general)).endDate).toBe("2030-01-10");
  });

  it("follows the last task when it moves to another phase", async () => {
    const other = ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "B" } })).json() as PhaseDTO).id;
    await mkTask(general, "2030-01-07", "2030-01-11");
    const last = await mkTask(general, "2030-01-07", "2030-01-25");
    const moved = (await (await patch(last.task.id, { phaseId: other })).json()) as TaskResultDTO;
    expect(moved.phases.map((p) => [p.id, p.endDate]).sort()).toEqual(
      [[general, "2030-01-11"], [other, "2030-01-25"]].sort(),
    );
    expect((await phase(general)).endDate).toBe("2030-01-11");
    expect((await phase(other)).endDate).toBe("2030-01-25");
  });

  it("falls back when the last task is deleted, and to null when the phase empties", async () => {
    const a = await mkTask(general, "2030-01-07", "2030-01-11");
    const b = await mkTask(general, "2030-01-07", "2030-01-25");
    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${b.task.id}` });
    expect((await phase(general)).endDate).toBe("2030-01-11");
    const del = await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${a.task.id}` });
    expect((await phase(general)).endDate).toBeNull();
    expect((del.json() as { phases: PhaseDTO[] }).phases[0]!.endDate).toBeNull();
  });

  it("flags a phase that ends after the project", async () => {
    const r = await mkTask(general, "2030-03-25", "2030-04-05");
    expect(r.exceedsProjectEnd).toBe(true);
    expect((await phase(general)).endDate).toBe("2030-04-05");
  });

  it("is restored by undo", async () => {
    const a = await mkTask(general, "2030-01-07", "2030-01-11");
    const edit = await patch(a.task.id, { dueDate: "2030-02-01" });
    await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${(edit.json() as TaskResultDTO).batchId}/undo` });
    expect((await phase(general)).endDate).toBe("2030-01-11");
    const del = await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${a.task.id}` });
    expect((await phase(general)).endDate).toBeNull();
    await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${(del.json() as { batchId: string }).batchId}/undo` });
    expect((await phase(general)).endDate).toBe("2030-01-11");
    // Undo of the creation removes the task and empties the phase again.
    const redo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${a.batchId}/undo` });
    expect(redo.statusCode).toBe(409); // the task was updated and re-created since
  });

  it("undoes a create and a cross-phase move", async () => {
    const other = ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "B" } })).json() as PhaseDTO).id;
    const a = await mkTask(general, "2030-01-07", "2030-01-11");
    const mv = (await (await patch(a.task.id, { phaseId: other, startDate: "2030-01-14", dueDate: "2030-01-18" })).json()) as TaskResultDTO;
    await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${mv.batchId}/undo` });
    expect((await phase(general)).endDate).toBe("2030-01-11");
    expect((await phase(other)).endDate).toBeNull();
    const undone = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${a.batchId}/undo` });
    expect(undone.statusCode).toBe(409); // the move bumped updated_at
  });

  it("undoes a plain create", async () => {
    const a = await mkTask(general, "2030-01-07", "2030-01-11");
    const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${a.batchId}/undo` });
    expect(undo.statusCode).toBe(200);
    expect((await phases(pid)).tasks).toHaveLength(0);
    expect((await phase(general)).endDate).toBeNull();
  });
});

describe("tasks", () => {
  it("creates a task with defaults: owner is the caller, quadrant backlog", async () => {
    const r = await mkTask(general, "2030-01-07", "2030-01-18");
    expect(r.task).toMatchObject({ ownerId: 1, status: "todo", quadrant: "backlog", orderIndex: 0, dueStatus: null });
    expect(r.task).not.toHaveProperty("slaStatus");
  });

  it("restamps quadrantSetAt when the quadrant changes, and only then", async () => {
    const t = (await mkTask(general, "2030-01-07", "2030-01-18")).task;
    ctx.db.prepare("UPDATE tasks SET quadrant_set_at = '2026-01-06T09:00:00.000Z' WHERE id = ?").run(t.id);
    const same = ((await (await patch(t.id, { quadrant: "backlog", title: "renamed" })).json()) as TaskResultDTO).task;
    expect(same.quadrantSetAt).toBe("2026-01-06T09:00:00.000Z");
    const promoted = ((await (await patch(t.id, { quadrant: "do" })).json()) as TaskResultDTO).task;
    expect(promoted.quadrant).toBe("do");
    expect(promoted.quadrantSetAt > "2026-01-06").toBe(true);
  });

  it("records completion when a task is done and clears it on reopen", async () => {
    const t = (await mkTask(general, "2030-01-07", "2030-01-18")).task;
    const done = ((await (await patch(t.id, { status: "done" })).json()) as TaskResultDTO).task;
    expect(done.completedAt).not.toBeNull();
    const reopened = ((await (await patch(t.id, { status: "in_progress" })).json()) as TaskResultDTO).task;
    expect(reopened.completedAt).toBeNull();
  });

  it("reads migrated tasks with a date-only completed_at", async () => {
    const t = (await mkTask(general, "2030-01-07", "2030-01-18")).task;
    ctx.db.prepare("UPDATE tasks SET status = 'done', completed_at = '2026-02-09' WHERE id = ?").run(t.id);
    const got = (await as(ctx, ctx.admin, { method: "GET", url: `/api/tasks/${t.id}` })).json() as TaskDTO;
    expect(got).toMatchObject({ completedAt: "2026-02-09", dueStatus: null });
    // Reopening and finishing again works with the tolerant timestamp.
    expect((await patch(t.id, { status: "todo" })).statusCode).toBe(200);
    expect((await patch(t.id, { status: "done" })).statusCode).toBe(200);
  });

  it("validates dates, phase membership and owners", async () => {
    expect((await addTask(general, "2030-01-10", "2030-01-09")).statusCode).toBe(400);
    expect((await addTask(general, "2030-01-07", "2030-01-09", { ownerId: 999 })).statusCode).toBe(400);
    const stranger = await createUser(ctx, "s@example.com");
    expect((await addTask(general, "2030-01-07", "2030-01-09", { ownerId: stranger.id })).statusCode).toBe(400);
    const p2 = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
    expect((await addTask(general, "2030-01-07", "2030-01-09", {}, ctx.admin, p2)).statusCode).toBe(400); // phase of another project
    expect((await addTask(9999, "2030-01-07", "2030-01-09")).statusCode).toBe(404);
    expect((await addTask(general, "2030-01-07", "2030-01-09", { priority: "high", quadrant: "bogus" })).statusCode).toBe(400);

    const t = (await mkTask(general, "2030-01-07", "2030-01-18")).task;
    expect((await patch(t.id, { dueDate: "2030-01-04" })).statusCode).toBe(400);
    expect((await patch(t.id, { phaseId: p2 })).statusCode).toBe(400);
    expect((await patch(9999, { title: "x" })).statusCode).toBe(404);
    expect((await patch(t.id, { status: "nope" })).statusCode).toBe(400);
    expect((await as(ctx, ctx.admin, { method: "DELETE", url: "/api/tasks/9999" })).statusCode).toBe(404);
  });

  it("selects an owner from project members and reassigns", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: bob.id, role: "editor" } });
    const t = (await mkTask(general, "2030-01-07", "2030-01-18", { ownerId: bob.id })).task;
    expect(t.ownerId).toBe(bob.id);
    const back = ((await (await patch(t.id, { ownerId: 1 })).json()) as TaskResultDTO).task;
    expect(back.ownerId).toBe(1);
  });

  it("orders tasks: append, reorder within a phase, move between phases", async () => {
    const other = ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "B" } })).json() as PhaseDTO).id;
    const a = (await mkTask(general, "2030-01-07", "2030-01-11")).task;
    const b = (await mkTask(general, "2030-01-07", "2030-01-11")).task;
    const c = (await mkTask(general, "2030-01-07", "2030-01-11")).task;
    const order = async (phaseId: number) =>
      (await phases(pid)).tasks.filter((t) => t.phaseId === phaseId).sort((x, y) => x.orderIndex - y.orderIndex).map((t) => t.id);
    expect(await order(general)).toEqual([a.id, b.id, c.id]);

    await patch(c.id, { orderIndex: 0 });
    expect(await order(general)).toEqual([c.id, a.id, b.id]);
    await patch(c.id, { orderIndex: 99 });
    expect(await order(general)).toEqual([a.id, b.id, c.id]);

    await patch(a.id, { phaseId: other, orderIndex: 0, startDate: "2030-01-14", dueDate: "2030-01-18" });
    expect(await order(general)).toEqual([b.id, c.id]);
    expect(await order(other)).toEqual([a.id]);
    const all = (await phases(pid)).tasks;
    expect(all.filter((t) => t.phaseId === general).map((t) => t.orderIndex).sort()).toEqual([0, 1]);

    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${b.id}` });
    expect((await phases(pid)).tasks.find((t) => t.id === c.id)!.orderIndex).toBe(0);
  });

  it("reports progress per phase and rolls it up across the project", async () => {
    const other = ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "B" } })).json() as PhaseDTO).id;
    const ids: number[] = [];
    for (let i = 0; i < 10; i++) ids.push((await mkTask(general, "2030-01-07", "2030-01-11")).task.id);
    for (let i = 0; i < 10; i++) await mkTask(other, "2030-01-14", "2030-01-18");
    for (const id of ids.slice(0, 8)) await patch(id, { status: "done" });
    const otherTasks = (await phases(pid)).tasks.filter((t) => t.phaseId === other);
    for (const t of otherTasks.slice(0, 2)) await patch(t.id, { status: "done" });
    const list = await phases(pid);
    expect(list.phases.find((p) => p.id === general)!.progress).toEqual({ done: 8, total: 10, percent: 80 });
    expect(list.phases.find((p) => p.id === other)!.progress).toEqual({ done: 2, total: 10, percent: 20 });
    expect(list.progress).toEqual({ done: 10, total: 20, percent: 50 });
    // Reopening lowers it again; an extra task lowers it too.
    await patch(ids[0]!, { status: "todo" });
    await mkTask(general, "2030-01-07", "2030-01-11");
    expect((await phase(general)).progress).toEqual({ done: 7, total: 11, percent: 64 });
  });

  it("lists tasks per project and across projects with filters", async () => {
    const t1 = (await mkTask(general, "2030-01-07", "2030-01-11", { quadrant: "do" })).task;
    await mkTask(general, "2030-01-07", "2030-01-11");
    const alice = await createUser(ctx, "alice@example.com");
    const p2 = await createProject(ctx, alice.cookie, "Hers", "2030-01-07", "2030-03-29");
    const g2 = (await phases(p2, alice.cookie)).phases[0]!.id;
    await addTask(g2, "2030-01-07", "2030-01-11", { quadrant: "do" }, alice.cookie, p2);

    const mine = (await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}/tasks` })).json() as TaskDTO[];
    expect(mine).toHaveLength(2);
    const aliceAll = (await as(ctx, alice.cookie, { method: "GET", url: "/api/tasks" })).json() as TaskDTO[];
    expect(aliceAll).toHaveLength(1);
    const adminDo = (await as(ctx, ctx.admin, { method: "GET", url: "/api/tasks?quadrant=do" })).json() as TaskDTO[];
    expect(adminDo).toHaveLength(2);
    const byProject = (await as(ctx, ctx.admin, { method: "GET", url: `/api/tasks?projectId=${pid}&quadrant=do` })).json() as TaskDTO[];
    expect(byProject.map((t) => t.id)).toEqual([t1.id]);
    expect((await as(ctx, alice.cookie, { method: "GET", url: `/api/tasks?projectId=${pid}` })).statusCode).toBe(404);
    expect((await as(ctx, ctx.admin, { method: "GET", url: "/api/tasks?due=overdue" })).json()).toEqual([]);
    expect((await as(ctx, ctx.admin, { method: "GET", url: "/api/tasks?quadrant=zzz" })).statusCode).toBe(400);
  });

  it("audits task changes and undoes an update", async () => {
    const t = (await mkTask(general, "2030-01-07", "2030-01-18")).task;
    const edit = (await (await patch(t.id, { title: "New", quadrant: "do" })).json()) as TaskResultDTO;
    const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${edit.batchId}/undo` });
    expect(undo.statusCode).toBe(200);
    const got = (await as(ctx, ctx.admin, { method: "GET", url: `/api/tasks/${t.id}` })).json() as TaskDTO;
    expect(got).toMatchObject({ title: "T", quadrant: "backlog", quadrantSetAt: t.quadrantSetAt });
    // Undoing the undo (redo) reapplies it.
    const redo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${(undo.json() as { batchId: string }).batchId}/undo` });
    expect(redo.statusCode).toBe(200);
    expect(((await as(ctx, ctx.admin, { method: "GET", url: `/api/tasks/${t.id}` })).json() as TaskDTO).title).toBe("New");
  });

  it("creating a project via the API also creates its General phase from the project start", async () => {
    const p2 = await createProject(ctx, ctx.admin, "Gamma", "2030-05-06", "2030-06-28");
    expect((await phases(p2)).phases[0]).toMatchObject({ name: "General", startDate: "2030-05-06" });
  });

  it("re-checks project access on undo and redo", async () => {
    const eve = await createUser(ctx, "eve@example.com");
    const member = (role: string) =>
      as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: eve.id, role } });
    await member("editor");
    const made = (await (await addTask(general, "2030-01-07", "2030-01-18", {}, eve.cookie)).json()) as TaskResultDTO;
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

    // Removed from the project: not found.
    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/projects/${pid}/members/${eve.id}` });
    expect((await as(ctx, eve.cookie, { method: "POST", url: undoUrl(made.batchId) })).statusCode).toBe(404);
    expect((await phases(pid)).tasks).toHaveLength(1);
  });
});

describe("sub-tasks", () => {
  const sub = async (parentId: number, extra: Record<string, unknown> = {}, phaseId = general) =>
    as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/tasks`, payload: { phaseId, title: "T", parentId, ...extra } });
  const all = async () => (await phases(pid)).tasks;

  it("creates sub-tasks under a top-level task, in the parent's phase, one level deep", async () => {
    const parent = (await mkTask(general, "2030-01-07", "2030-01-18")).task;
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
    expect((await addTask(general, "2030-01-08", "2030-01-10", { parentId: parent.id }, ctx.admin, p2)).statusCode).toBe(400);
    expect((await sub(999999)).statusCode).toBe(404);
  });

  it("keeps a sub-task in its parent's phase; moving the parent moves its sub-tasks", async () => {
    const parent = (await mkTask(general, "2030-01-07", "2030-01-18")).task;
    const child = ((await (await sub(parent.id)).json()) as TaskResultDTO).task;
    const other = ((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "B" } })).json() as PhaseDTO).id;
    expect((await patch(child.id, { phaseId: other })).statusCode).toBe(400);
    expect((await patch(parent.id, { phaseId: other })).statusCode).toBe(200);
    const tasks = await all();
    expect(tasks.find((t) => t.id === child.id)).toMatchObject({ phaseId: other, parentId: parent.id });
  });

  it("deleting a parent deletes its sub-tasks, and one undo restores them all", async () => {
    const parent = (await mkTask(general, "2030-01-07", "2030-01-18")).task;
    const c1 = ((await (await sub(parent.id, { title: "c1" })).json()) as TaskResultDTO).task;
    const c2 = ((await (await sub(parent.id, { title: "c2" })).json()) as TaskResultDTO).task;
    const del = (await (await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${parent.id}` })).json()) as { batchId: string };
    expect(await all()).toEqual([]);
    const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${del.batchId}/undo` });
    expect(undo.statusCode).toBe(200);
    expect((await all()).map((t) => [t.id, t.parentId]).sort()).toEqual([[parent.id, null], [c1.id, parent.id], [c2.id, parent.id]].sort());
  });

  it("deleting a sub-task leaves its siblings in order", async () => {
    const parent = (await mkTask(general, "2030-01-07", "2030-01-18")).task;
    const c1 = ((await (await sub(parent.id)).json()) as TaskResultDTO).task;
    const c2 = ((await (await sub(parent.id)).json()) as TaskResultDTO).task;
    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${c1.id}` });
    expect((await all()).find((t) => t.id === c2.id)!.orderIndex).toBe(0);
  });

  it("sub-tasks have no dates of their own: they share the parent's, follow it, and stay out of the schedule", async () => {
    const parent = (await mkTask(general, "2030-01-07", "2030-01-11")).task;
    // Dates are optional for a sub-task, and any given are ignored in favour of the parent's.
    const res = await as(ctx, ctx.admin, {
      method: "POST",
      url: `/api/projects/${pid}/tasks`,
      payload: { phaseId: general, parentId: parent.id, title: "Child", status: "done", startDate: "2030-02-01", dueDate: "2030-02-20" },
    });
    expect(res.statusCode).toBe(201);
    const child = (res.json() as TaskResultDTO).task;
    expect(child).toMatchObject({ startDate: "2030-01-07", dueDate: "2030-01-11", dueStatus: null });
    // The phase's end comes from top-level dates; the sub-task still counts toward progress.
    expect(await phase(general)).toMatchObject({ endDate: "2030-01-11", progress: { done: 1, total: 2 } });

    // Editing a sub-task's dates is refused; moving the parent's dates moves the sub-task's.
    expect((await patch(child.id, { dueDate: "2030-01-30" })).statusCode).toBe(400);
    await patch(parent.id, { startDate: "2030-01-08", dueDate: "2030-01-18" });
    expect((await all()).find((t) => t.id === child.id)).toMatchObject({ startDate: "2030-01-08", dueDate: "2030-01-18" });
    expect((await phase(general)).endDate).toBe("2030-01-18");

    // Sub-tasks are only To do or Done.
    expect((await patch(child.id, { status: "in_progress" })).statusCode).toBe(400);
    expect((await sub(parent.id, { status: "review" })).statusCode).toBe(400);
    expect((await patch(child.id, { status: "todo" })).statusCode).toBe(200);

    // A top-level task still needs dates.
    expect((await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/tasks`, payload: { phaseId: general, title: "No dates" } })).statusCode).toBe(400);
  });
});

describe("project start follows its earliest task", () => {
  const project = async () =>
    ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}` })).json() as { project: { startDate: string; predictedEndDate: string } }).project;

  it("moves earlier when a task starts before it, without carrying other tasks, and undoes", async () => {
    const a = await mkTask(general, "2030-01-08", "2030-01-11");
    const edit = (await (await patch(a.task.id, { startDate: "2029-12-20", dueDate: "2029-12-28" })).json()) as TaskResultDTO;
    expect(edit.projectStartChange).toEqual({ oldStart: "2030-01-07", newStart: "2029-12-20" });
    expect(await project()).toMatchObject({ startDate: "2029-12-20", predictedEndDate: "2030-03-29" });
    expect((await phase(general)).startDate).toBe("2029-12-20");

    // Moving it back later does not shrink the project.
    const later = (await (await patch(a.task.id, { startDate: "2030-01-08", dueDate: "2030-01-11" })).json()) as TaskResultDTO;
    expect(later.projectStartChange).toBeNull();
    expect((await project()).startDate).toBe("2029-12-20");

  });

  it("is restored by undo and reapplied by redo", async () => {
    const a = await mkTask(general, "2030-01-08", "2030-01-11");
    const edit = (await (await patch(a.task.id, { startDate: "2029-12-20", dueDate: "2029-12-28" })).json()) as TaskResultDTO;
    const undone = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${edit.batchId}/undo` });
    expect(undone.statusCode).toBe(200);
    expect((await project()).startDate).toBe("2030-01-07");
    const redo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${(undone.json() as { batchId: string }).batchId}/undo` });
    expect(redo.statusCode).toBe(200);
    expect((await project()).startDate).toBe("2029-12-20");
  });

  it("also applies to a new task", async () => {
    const r = await mkTask(general, "2030-01-02", "2030-01-04");
    expect(r.projectStartChange).toEqual({ oldStart: "2030-01-07", newStart: "2030-01-02" });
    expect((await project()).startDate).toBe("2030-01-02");
  });
});

describe("roadmap progress roll-up", () => {
  it("includes each project's done ÷ all tasks across its phases in the project list, for viewers too", async () => {
    const design = (
      await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/phases`, payload: { name: "Design" } })
    ).json() as PhaseDTO;
    const a = await mkTask(general, "2030-01-07", "2030-01-08");
    await mkTask(general, "2030-01-07", "2030-01-09");
    const c = await mkTask(design.id, "2030-01-10", "2030-01-10");
    await mkTask(design.id, "2030-01-10", "2030-01-11");
    expect((await patch(a.task.id, { status: "done" })).statusCode).toBe(200);
    expect((await patch(c.task.id, { status: "done" })).statusCode).toBe(200);
    const empty = await createProject(ctx, ctx.admin, "Empty", "2030-01-07", "2030-02-01");

    const viewer = await createUser(ctx, "vera@example.com");
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: viewer.id, role: "viewer" } });

    const adminList = (await as(ctx, ctx.admin, { method: "GET", url: "/api/projects" })).json() as ProjectListDTO;
    expect(adminList.projects.find((p) => p.id === pid)!.progress).toEqual({ done: 2, total: 4, percent: 50 });
    expect(adminList.projects.find((p) => p.id === empty)!.progress).toEqual({ done: 0, total: 0, percent: null });

    const viewerList = (await as(ctx, viewer.cookie, { method: "GET", url: "/api/projects" })).json() as ProjectListDTO;
    expect(viewerList.projects.map((p) => p.id)).toEqual([pid]);
    expect(viewerList.projects[0]!.progress).toEqual({ done: 2, total: 4, percent: 50 });
  });
});

describe("re-deriving phase dates saved before they followed tasks", () => {
  it("sets a phase's start and end from its tasks, once", async () => {
    const t = await mkTask(general, "2030-01-09", "2030-01-15");
    ctx.db.prepare("UPDATE project_phases SET start_date = '2030-01-07', end_date = '2030-01-20' WHERE id = ?").run(general);
    expect(recomputeAllPhaseDates(ctx.db)).toBe(1);
    expect(await phase(general)).toMatchObject({ startDate: "2030-01-09", endDate: "2030-01-15" });
    expect(recomputeAllPhaseDates(ctx.db)).toBe(0);
    expect(t.task.id).toBeGreaterThan(0);
  });
});
