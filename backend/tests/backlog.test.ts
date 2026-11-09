import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BacklogDTO, PhaseListDTO, PinnedTaskDTO, ProjectListDTO, SearchResultsDTO, TaskDTO, TeamOverviewDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";
import type { TaskResultDTO } from "../src/services/taskService.js";
import { runReminderCheck } from "../src/services/reminderJob.js";

let ctx: TestContext;
let pid: number;
let general: number;

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  general = ((await get<PhaseListDTO>(ctx.admin, `/api/projects/${pid}/phases`)).phases[0]!).id;
});
afterEach(async () => {
  await ctx.app.close();
});

async function get<T>(cookie: string, url: string): Promise<T> {
  const res = await as(ctx, cookie, { method: "GET", url });
  if (res.statusCode >= 400) throw new Error(res.body);
  return res.json() as T;
}
async function json<T>(cookie: string, method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT", url: string, payload?: unknown): Promise<{ status: number; body: T }> {
  const res = await as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
  return { status: res.statusCode, body: res.json() as T };
}
const createTask = (cookie: string, extra: Record<string, unknown> = {}) =>
  json<TaskResultDTO>(cookie, "POST", `/api/projects/${pid}/tasks`, { phaseId: general, title: "T", ...extra });
const backlogTask = (cookie: string, extra: Record<string, unknown> = {}) =>
  json<TaskDTO & { batchId: string }>(cookie, "POST", "/api/backlog/tasks", { title: "Backlog task", ...extra });
const backlog = (cookie: string) => get<BacklogDTO>(cookie, "/api/backlog");
const undo = (batchId: string) => json(ctx.admin, "POST", `/api/audit/batches/${batchId}/undo`);

describe("the shared backlog", () => {
  it("creates unowned tasks, lists them for everyone, and saves one workspace order", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    const a = await backlogTask(ctx.admin);
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ ownerId: null, isBacklog: true, isPinned: false, reminderAt: null });
    const b = await backlogTask(ctx.admin, { ownerId: bob.id });
    expect(b.body.ownerId).toBe(bob.id);

    expect((await backlog(ctx.admin)).tasks.map((t) => t.id)).toEqual([a.body.id, b.body.id]);
    expect((await backlog(bob.cookie)).tasks.map((t) => t.id)).toEqual([a.body.id, b.body.id]);

    const order = await json<{ tasks: TaskDTO[]; batchId: string }>(bob.cookie, "POST", "/api/backlog/reorder", {
      taskIds: [b.body.id, a.body.id],
    });
    expect(order.status).toBe(200);
    expect((await backlog(ctx.admin)).tasks.map((t) => t.id)).toEqual([b.body.id, a.body.id]);
    expect((await json(ctx.admin, "POST", "/api/backlog/reorder", { taskIds: [a.body.id] })).status).toBe(409);

    // Undo restores the order for everyone.
    expect((await undo(order.body.batchId)).status).toBe(200);
    expect((await backlog(bob.cookie)).tasks.map((t) => t.id)).toEqual([a.body.id, b.body.id]);
  });

  it("moves a roadmap task and its sub-tasks in, clears the reminder, and undo restores both", async () => {
    const task = (await createTask(ctx.admin, { reminderAt: "2030-01-20T09:00" })).body.task;
    const sub = (await createTask(ctx.admin, { parentId: task.id, title: "Sub" })).body.task;
    const moved = await json<TaskDTO & { batchId: string }>(ctx.admin, "POST", `/api/tasks/${task.id}/move-to-backlog`);
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ id: task.id, isBacklog: true, reminderAt: null, dueStatus: null });
    const list = await backlog(ctx.admin);
    expect(list.tasks.map((t) => t.id)).toEqual([task.id, sub.id]);
    expect(list.tasks.find((t) => t.id === sub.id)!.projectId).toBe(list.projectId);
    expect((await get<PhaseListDTO>(ctx.admin, `/api/projects/${pid}/phases`)).tasks).toEqual([]);

    // A backlog task never notifies, and its reminder cannot be set.
    expect((await runReminderCheck(ctx.db, new Date("2031-01-01T00:00:00.000Z"))).notified).toEqual([]);
    expect((await json(ctx.admin, "PATCH", `/api/tasks/${task.id}`, { reminderAt: "2030-01-20T09:00" })).status).toBe(400);

    expect((await undo(moved.body.batchId)).status).toBe(200);
    const restored = (await get<PhaseListDTO>(ctx.admin, `/api/projects/${pid}/phases`)).tasks;
    expect(restored.map((t) => [t.id, t.reminderAt, t.isBacklog])).toEqual([
      [task.id, "2030-01-20T09:00", false],
      [sub.id, null, false],
    ]);
  });

  it("moves out to the roadmap keeping owner, tags and sub-tasks, without a reminder", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    await json(ctx.admin, "POST", `/api/projects/${pid}/members`, { userId: bob.id, role: "editor" });
    const source = (await createTask(ctx.admin, { ownerId: bob.id, reminderAt: "2030-01-20T09:00" })).body.task;
    const sub = (await createTask(ctx.admin, { parentId: source.id, title: "Sub" })).body.task;
    const tag = (await json<{ id: number }>(ctx.admin, "POST", "/api/tags", { name: "bug", color: "#112233" })).body;
    await json(ctx.admin, "PUT", `/api/tasks/${source.id}/tags`, { tagIds: [tag.id] });
    await json(ctx.admin, "POST", `/api/tasks/${source.id}/move-to-backlog`);

    const out = await json<TaskDTO & { batchId: string }>(ctx.admin, "POST", `/api/tasks/${source.id}/move-to-roadmap`, {
      projectId: pid,
      phaseId: general,
    });
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ ownerId: bob.id, reminderAt: null, tagIds: [tag.id], isBacklog: false });
    const tasks = (await get<PhaseListDTO>(ctx.admin, `/api/projects/${pid}/phases`)).tasks;
    expect(tasks.map((t) => t.id).sort()).toEqual([source.id, sub.id].sort());
  });

  it("gives an unowned task to the caller when it moves to the roadmap", async () => {
    const b = await backlogTask(ctx.admin, { ownerId: null });
    const out = await json<TaskDTO>(ctx.admin, "POST", `/api/tasks/${b.body.id}/move-to-roadmap`, {
      projectId: pid,
      phaseId: general,
    });
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ ownerId: 1, isBacklog: false });
  });

  it("moves out to the caller's board, reassigning it", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    const b = await backlogTask(ctx.admin, { ownerId: bob.id });
    const moved = await json<TaskDTO & { batchId: string }>(ctx.admin, "POST", `/api/tasks/${b.body.id}/move-to-board`, {});
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ ownerId: 1, isBacklog: false });
    expect((await backlog(ctx.admin)).tasks).toEqual([]);
  });

  it("pins from the backlog without moving it, taking it over in one undo step", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    const b = await backlogTask(ctx.admin, { ownerId: bob.id });
    const pinned = await json<TaskResultDTO>(ctx.admin, "PATCH", `/api/tasks/${b.body.id}`, {
      isPinned: true,
      ownerId: 1,
    });
    expect(pinned.status).toBe(200);
    expect(pinned.body.task).toMatchObject({ isPinned: true, ownerId: 1, isBacklog: true, reminderAt: null });
    expect((await backlog(ctx.admin)).tasks.map((t) => t.id)).toEqual([b.body.id]);
    const list = await get<PinnedTaskDTO[]>(ctx.admin, "/api/tasks/pinned");
    expect(list.map((p) => [p.id, p.isBacklog])).toEqual([[b.body.id, true]]);

    expect((await undo(pinned.body.batchId)).status).toBe(200);
    expect((await get<TaskDTO>(ctx.admin, `/api/tasks/${b.body.id}`))).toMatchObject({ isPinned: false, ownerId: bob.id });
  });

  it("delegates in one undoable step and eliminates with undo", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    await json(ctx.admin, "POST", `/api/projects/${pid}/members`, { userId: bob.id, role: "editor" });
    const task = (await createTask(ctx.admin)).body.task;
    await json(ctx.admin, "POST", `/api/tasks/${task.id}/move-to-backlog`);
    const delegated = await json<TaskResultDTO>(ctx.admin, "PATCH", `/api/tasks/${task.id}`, { ownerId: bob.id });
    expect(delegated.body.task.ownerId).toBe(bob.id);
    expect((await undo(delegated.body.batchId)).status).toBe(200);
    expect((await get<TaskDTO>(ctx.admin, `/api/tasks/${task.id}`)).ownerId).toBe(1);

    const gone = await json<{ batchId: string }>(ctx.admin, "DELETE", `/api/tasks/${task.id}`);
    expect(gone.status).toBe(200);
    expect((await backlog(ctx.admin)).tasks).toEqual([]);
    expect((await undo(gone.body.batchId)).status).toBe(200);
    expect((await backlog(ctx.admin)).tasks.map((t) => t.id)).toEqual([task.id]);
  });

  it("appears in search and the team overview under its owner", async () => {
    await backlogTask(ctx.admin, { title: "Shared needle", ownerId: 1 });
    for (const scope of ["backlog", "all"]) {
      const found = await get<SearchResultsDTO>(ctx.admin, `/api/search?q=needle&scope=${scope}`);
      expect(found.tasks.map((t) => [t.title, t.isBacklog])).toEqual([["Shared needle", true]]);
    }
    // The backlog is its own scope: the Roadmap scope no longer lists its tasks.
    expect((await get<SearchResultsDTO>(ctx.admin, "/api/search?q=needle&scope=roadmap")).tasks).toEqual([]);
    const overview = await get<TeamOverviewDTO>(ctx.admin, "/api/overview/team");
    expect(overview.users.find((u) => u.userId === 1)!.openByProject.some((p) => p.projectName === "Backlog")).toBe(true);
    // The hidden backlog project never shows on the roadmap itself.
    const projects = await get<ProjectListDTO>(ctx.admin, "/api/projects");
    expect(projects.projects.map((p) => p.name)).not.toContain("Backlog");
  });
});
