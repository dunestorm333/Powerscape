import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ArchiveDTO, PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, value, type TestContext } from "./helpers.js";
import type { TaskResultDTO } from "../src/services/taskService.js";

let ctx: TestContext;
let pid: number;
let phase: number;

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  phase = ((await get<PhaseListDTO>(ctx.admin, `/api/projects/${pid}/phases`)).phases[0]!).id;
});
afterEach(async () => {
  await ctx.app.close();
});

async function get<T>(cookie: string, url: string): Promise<T> {
  const res = await as(ctx, cookie, { method: "GET", url });
  if (res.statusCode >= 400) throw new Error(res.body);
  return res.json() as T;
}
async function call(cookie: string, method: "POST" | "DELETE" | "PATCH", url: string, payload?: unknown) {
  const res = await as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
  return { status: res.statusCode, body: res.body ? (JSON.parse(res.body) as unknown) : null };
}
async function task(title: string, extra: Record<string, unknown> = {}): Promise<number> {
  const res = await call(ctx.admin, "POST", `/api/projects/${pid}/tasks`, { phaseId: phase, title, ...extra });
  expect(res.status).toBe(201);
  return (res.body as TaskResultDTO).task.id;
}
const phaseTasks = async () =>
  (await get<TaskDTO[]>(ctx.admin, `/api/projects/${pid}/tasks`)).filter((t) => t.parentId === null).map((t) => t.title);

describe("archived tasks", () => {
  it("leave the board, keep their sub-tasks, and come back at the end of the phase", async () => {
    const a = await task("A");
    await task("B");
    await call(ctx.admin, "POST", `/api/projects/${pid}/tasks`, { phaseId: phase, title: "A child", parentId: a });
    expect((await call(ctx.admin, "POST", `/api/tasks/${a}/archive`)).status).toBe(200);

    expect(await phaseTasks()).toEqual(["B"]);
    expect((await get<TaskDTO[]>(ctx.admin, "/api/tasks")).map((t) => t.title)).toEqual(["B"]);
    const archive = await get<ArchiveDTO>(ctx.admin, "/api/archive");
    expect(archive.tasks).toMatchObject([{ id: a, title: "A", subtaskCount: 1, projectName: "Alpha", canDelete: true }]);

    expect((await call(ctx.admin, "POST", `/api/tasks/${a}/restore`)).status).toBe(200);
    expect(await phaseTasks()).toEqual(["B", "A"]);
    expect((await get<ArchiveDTO>(ctx.admin, "/api/archive")).tasks).toEqual([]);
    const all = await get<TaskDTO[]>(ctx.admin, `/api/projects/${pid}/tasks`);
    expect(all.find((t) => t.title === "A child")).toBeTruthy();
  });

  it("can't be archived twice", async () => {
    const a = await task("A");
    await call(ctx.admin, "POST", `/api/tasks/${a}/archive`);
    expect((await call(ctx.admin, "POST", `/api/tasks/${a}/archive`)).status).toBe(409);
  });

  it("include a sub-task archived on its own, which goes back under its parent", async () => {
    const a = await task("A");
    const sub = async (title: string) =>
      ((await call(ctx.admin, "POST", `/api/projects/${pid}/tasks`, { phaseId: phase, title, parentId: a })).body as TaskResultDTO).task.id;
    const kid = await sub("Kid");
    await sub("Other");
    expect((await call(ctx.admin, "POST", `/api/tasks/${kid}/archive`)).status).toBe(200);
    const live = async () => (await get<TaskDTO[]>(ctx.admin, `/api/projects/${pid}/tasks`)).filter((t) => t.parentId === a);
    expect((await live()).map((t) => [t.title, t.orderIndex])).toEqual([["Other", 0]]);
    expect((await get<ArchiveDTO>(ctx.admin, "/api/archive")).tasks).toMatchObject([{ id: kid, title: "Kid", parentTitle: "A" }]);

    // Archiving the parent later doesn't fold the sub-task into it: each restores on its own.
    await call(ctx.admin, "POST", `/api/tasks/${a}/archive`);
    expect((await get<ArchiveDTO>(ctx.admin, "/api/archive")).tasks.map((t) => t.id).sort()).toEqual([a, kid].sort());
    await call(ctx.admin, "POST", `/api/tasks/${a}/restore`);
    expect((await live()).map((t) => t.title)).toEqual(["Other"]);
    expect((await call(ctx.admin, "POST", `/api/tasks/${kid}/restore`)).status).toBe(200);
    expect((await live()).map((t) => [t.title, t.orderIndex])).toEqual([["Other", 0], ["Kid", 1]]);
  });

  it("leave out an archived open sub-task when completing its parent, which reopens on restore", async () => {
    const a = await task("A");
    const sub = async (title: string) =>
      ((await call(ctx.admin, "POST", `/api/projects/${pid}/tasks`, { phaseId: phase, title, parentId: a })).body as TaskResultDTO).task.id;
    const open = await sub("Open");
    const done = await sub("Done");
    await call(ctx.admin, "PATCH", `/api/tasks/${done}`, { status: "done" });
    expect((await call(ctx.admin, "PATCH", `/api/tasks/${a}`, { status: "done" })).status).toBe(400);

    await call(ctx.admin, "POST", `/api/tasks/${open}/archive`);
    expect((await call(ctx.admin, "PATCH", `/api/tasks/${a}`, { status: "done" })).status).toBe(200);

    await call(ctx.admin, "POST", `/api/tasks/${open}/restore`);
    const parent = (await get<TaskDTO[]>(ctx.admin, `/api/projects/${pid}/tasks`)).find((t) => t.id === a);
    expect(parent?.status).toBe("review");
  });

  it("restore a sub-task as a task of its own while its parent is archived", async () => {
    const a = await task("A");
    const kid = ((await call(ctx.admin, "POST", `/api/projects/${pid}/tasks`, { phaseId: phase, title: "Kid", parentId: a })).body as TaskResultDTO).task.id;
    await call(ctx.admin, "POST", `/api/tasks/${kid}/archive`);
    await call(ctx.admin, "POST", `/api/tasks/${a}/archive`);
    // Sub-tasks archived with their parent restore with it, not alone.
    await call(ctx.admin, "POST", `/api/tasks/${kid}/restore`);
    expect(await phaseTasks()).toEqual(["Kid"]);
  });

  it("refuse a sub-task shared with a linked task", async () => {
    const a = await task("A");
    const b = await task("B");
    const kid = ((await call(ctx.admin, "POST", `/api/projects/${pid}/tasks`, { phaseId: phase, title: "Kid", parentId: a })).body as TaskResultDTO).task.id;
    expect((await call(ctx.admin, "POST", `/api/tasks/${a}/link-subtasks`, { targetId: b })).status).toBeLessThan(300);
    expect((await call(ctx.admin, "POST", `/api/tasks/${kid}/archive`)).status).toBe(400);
  });

  it("are deleted for good, children included, only once archived", async () => {
    const a = await task("A");
    await call(ctx.admin, "POST", `/api/projects/${pid}/tasks`, { phaseId: phase, title: "Kid", parentId: a });
    expect((await call(ctx.admin, "DELETE", `/api/tasks/${a}/permanent`)).status).toBe(409);
    await call(ctx.admin, "POST", `/api/tasks/${a}/archive`);
    expect((await call(ctx.admin, "DELETE", `/api/tasks/${a}/permanent`)).status).toBe(204);
    expect(await value(ctx.db`SELECT COUNT(*) FROM tasks WHERE project_id = ${pid}`)).toBe(0);
  });

  it("can be deleted for good only by project admins", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    await call(ctx.admin, "POST", `/api/projects/${pid}/members`, { userId: bob.id, role: "editor" });
    const a = await task("A");
    await call(bob.cookie, "POST", `/api/tasks/${a}/archive`);
    const seen = await get<ArchiveDTO>(bob.cookie, "/api/archive");
    expect(seen.tasks[0]).toMatchObject({ id: a, canDelete: false });
    expect((await call(bob.cookie, "DELETE", `/api/tasks/${a}/permanent`)).status).toBe(403);
    expect((await call(bob.cookie, "POST", `/api/tasks/${a}/restore`)).status).toBe(200);
  });
});

describe("archived projects", () => {
  it("are listed, restored, and deleted for good with everything in them", async () => {
    await task("A");
    expect((await call(ctx.admin, "DELETE", `/api/projects/${pid}/permanent`)).status).toBe(409);
    await call(ctx.admin, "DELETE", `/api/projects/${pid}`);
    const archive = await get<ArchiveDTO>(ctx.admin, "/api/archive");
    expect(archive.projects).toMatchObject([{ id: pid, name: "Alpha", taskCount: 1, canManage: true }]);

    expect((await call(ctx.admin, "POST", `/api/projects/${pid}/restore`)).status).toBe(204);
    expect((await get<ArchiveDTO>(ctx.admin, "/api/archive")).projects).toEqual([]);

    await call(ctx.admin, "DELETE", `/api/projects/${pid}`);
    expect((await call(ctx.admin, "DELETE", `/api/projects/${pid}/permanent`)).status).toBe(204);
    expect(await value(ctx.db`SELECT COUNT(*) FROM projects WHERE id = ${pid}`)).toBe(0);
    expect(await value(ctx.db`SELECT COUNT(*) FROM tasks WHERE project_id = ${pid}`)).toBe(0);
    expect(await value(ctx.db`SELECT COUNT(*) FROM project_phases WHERE project_id = ${pid}`)).toBe(0);
  });
});
