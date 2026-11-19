import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { as, callTool, createApiKey, createProject, createUser, mcp, setup, toolOk, value, type TestContext } from "./helpers.js";

// Tools and options that do in one call what used to take several: tasks with their sub-tasks
// and tags, several tasks at once, tag changes, per-task updates, "me", and wider reads.

type U = { cookie: string; id: number; key: string };
let ctx: TestContext;
let alex: U, sam: U;
let pid: number;
let general: number;

const req = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown, cookie = ctx.admin) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });

async function ok<T>(res: Promise<{ statusCode: number; body: string; json: () => unknown }>): Promise<T> {
  const r = await res;
  if (r.statusCode >= 300) throw new Error(`${r.statusCode}: ${r.body}`);
  return (r.body ? r.json() : undefined) as T;
}

async function user(email: string): Promise<U> {
  const u = await createUser(ctx, email);
  return { ...u, key: await createApiKey(ctx, u.cookie) };
}

async function mkTask(title: string, owner: U, extra: Record<string, unknown> = {}): Promise<TaskDTO> {
  return (await ok<{ task: TaskDTO }>(req("POST", `/api/projects/${pid}/tasks`, { phaseId: general, title, ...extra }, owner.cookie))).task;
}

const tagNamesOf = (id: number) =>
  ctx.db<{ name: string }[]>`SELECT g.name::text AS name FROM task_tags t JOIN tags g ON g.id = t.tag_id WHERE t.task_id = ${id} ORDER BY g.name`.then((r) =>
    r.map((x) => x.name),
  );

beforeEach(async () => {
  ctx = await setup();
  alex = await user("alex@example.com");
  sam = await user("sam@example.com");
  pid = await createProject(ctx, alex.cookie, "Alpha", "2030-01-07", "2030-03-29");
  general = (await ok<PhaseListDTO>(req("GET", `/api/projects/${pid}/phases`, undefined, alex.cookie))).phases[0]!.id;
  await ok(req("POST", `/api/projects/${pid}/members`, { userId: sam.id, role: "editor" }, alex.cookie));
});
afterEach(async () => {
  await ctx.app.close();
});

describe("creating tasks", () => {
  it("creates a task with its sub-tasks and tags in one call", async () => {
    const r = await toolOk(ctx, alex.key, "create_task", {
      projectId: pid,
      phaseId: general,
      title: "Launch",
      tags: [{ name: "Release" }],
      subtasks: [{ title: "Write notes" }, { title: "Ship", ownerId: "me", status: "done" }],
    });
    expect(r.task.subtasks.map((s: { title: string }) => s.title)).toEqual(["Write notes", "Ship"]);
    expect(r.task.subtasks[1]).toMatchObject({ status: "done", owner: { id: alex.id } });
    expect(r.task.tags.map((t: { name: string }) => t.name)).toEqual(["Release"]);
    expect(r.tags.created.map((t: { name: string }) => t.name)).toEqual(["Release"]);
  });

  it("refuses sub-tasks or tags on a sub-task, changing nothing", async () => {
    const parent = await mkTask("Parent", alex);
    const r = await callTool(ctx, alex.key, "create_task", { projectId: pid, phaseId: general, parentId: parent.id, title: "Child", subtasks: [{ title: "Grandchild" }] });
    expect(r.isError).toBe(true);
    expect(await value(ctx.db`SELECT COUNT(*) FROM tasks WHERE parent_id = ${parent.id}`)).toBe(0);
  });

  it("creates several tasks at once, all or none", async () => {
    const r = await toolOk(ctx, alex.key, "create_tasks", {
      projectId: pid,
      tasks: [
        { phaseId: general, title: "One", tags: [{ name: "Ops" }] },
        { phaseId: general, title: "Two", ownerId: sam.id, subtasks: [{ title: "Two.a" }] },
      ],
    });
    expect(r.tasks.map((t: { title: string }) => t.title)).toEqual(["One", "Two"]);
    expect(r.tasks[1]).toMatchObject({ owner: { id: sam.id }, subtasks: [{ title: "Two.a" }] });
    expect(r.tags.created.map((t: { name: string }) => t.name)).toEqual(["Ops"]);

    const before = await value(ctx.db`SELECT COUNT(*) FROM tasks WHERE project_id = ${pid}`);
    const bad = await callTool(ctx, alex.key, "create_tasks", { projectId: pid, tasks: [{ phaseId: general, title: "Three" }, { phaseId: 999999, title: "Four" }] });
    expect(bad.isError).toBe(true);
    expect(await value(ctx.db`SELECT COUNT(*) FROM tasks WHERE project_id = ${pid}`)).toBe(before);
  });
});

describe("updating tasks", () => {
  it("adds and removes tags with other fields, keeping the rest", async () => {
    const task = await mkTask("Tagged", alex);
    await toolOk(ctx, alex.key, "set_task_tags", { taskId: task.id, tags: [{ name: "Keep" }, { name: "Drop" }] });
    const r = await toolOk(ctx, alex.key, "update_task", { taskId: task.id, status: "review", addTags: [{ name: "New" }], removeTags: ["drop"] });
    expect(r.task.status).toBe("review");
    expect(await tagNamesOf(task.id)).toEqual(["Keep", "New"]);
  });

  it("gives each task its own change, and the same change to many", async () => {
    const a = await mkTask("A", alex);
    const b = await mkTask("B", alex);
    const r = await toolOk(ctx, alex.key, "update_tasks", {
      taskIds: [a.id, b.id],
      changes: { addTags: [{ name: "Sprint" }] },
      updates: [
        { taskId: a.id, status: "done" },
        { taskId: b.id, title: "B2", ownerId: "me" },
      ],
    });
    expect(r.tasks).toHaveLength(4);
    expect(await tagNamesOf(a.id)).toEqual(["Sprint"]);
    expect(await tagNamesOf(b.id)).toEqual(["Sprint"]);
    expect(await value(ctx.db`SELECT status FROM tasks WHERE id = ${a.id}`)).toBe("done");
    expect(await value(ctx.db`SELECT title FROM tasks WHERE id = ${b.id}`)).toBe("B2");
  });

  it("asks once for other users' tasks among per-task updates", async () => {
    const mine = await mkTask("Mine", alex);
    const theirs = await mkTask("Theirs", sam);
    const args = { updates: [{ taskId: mine.id, status: "done" }, { taskId: theirs.id, status: "done" }] };
    const first = await callTool(ctx, alex.key, "update_tasks", args);
    expect(first.structuredContent).toMatchObject({ approvalRequired: true, summary: { totalTasks: 1 } });
    expect(await value(ctx.db`SELECT status FROM tasks WHERE id = ${mine.id}`)).toBe("todo");
    await toolOk(ctx, alex.key, "update_tasks", { ...args, confirmation: first.structuredContent.confirmation });
    expect(await value(ctx.db`SELECT status FROM tasks WHERE id = ${theirs.id}`)).toBe("done");
  });

  it("refuses taskIds without changes", async () => {
    const a = await mkTask("A", alex);
    expect((await callTool(ctx, alex.key, "update_tasks", { taskIds: [a.id] })).isError).toBe(true);
  });

  it("takes \"me\" for an owner", async () => {
    const r = await toolOk(ctx, sam.key, "create_task", { projectId: pid, phaseId: general, title: "Sam's", ownerId: "me" });
    expect(r.task.owner.id).toBe(sam.id);
    const mine = await mkTask("Mine", alex);
    await toolOk(ctx, alex.key, "update_task", { taskId: mine.id, ownerId: sam.id });
    const back = await toolOk(ctx, sam.key, "update_task", { taskId: mine.id, ownerId: "me" });
    expect(back.task.owner.id).toBe(sam.id);
  });
});

describe("subscribers and archive in one tool each", () => {
  it("removes a task's subscriber override with remove: true", async () => {
    const task = await mkTask("Watched", alex);
    await toolOk(ctx, alex.key, "set_task_subscriber", { taskId: task.id, userId: sam.id, role: "notify" });
    const r = await toolOk(ctx, alex.key, "set_task_subscriber", { taskId: task.id, userId: sam.id, remove: true });
    expect(r.overrides).toEqual([]);
  });

  it("subscribes and unsubscribes a project's subscriber", async () => {
    expect((await toolOk(ctx, alex.key, "set_project_subscriber", { projectId: pid, userId: sam.id, role: "cc" })).subscriber.user.id).toBe(sam.id);
    expect((await toolOk(ctx, alex.key, "set_project_subscriber", { projectId: pid, userId: sam.id, remove: true })).removed).toBe(true);
  });
});

describe("reads that save a call", () => {
  it("whoami lists the user's workspaces", async () => {
    const me = await toolOk(ctx, alex.key, "whoami");
    expect(me.workspaces.length).toBeGreaterThan(0);
    expect(me.user.currentWorkspaceId).toBe(me.workspaces[0].id);
  });

  it("get_project includes phases and compact tasks", async () => {
    await mkTask("Visible", alex);
    const r = await toolOk(ctx, alex.key, "get_project", { projectId: pid, include: ["phases", "tasks"] });
    expect(r.phases.phases[0].id).toBe(general);
    expect(r.tasks.tasks[0]).toMatchObject({ title: "Visible", owner: { id: alex.id } });
    expect(r.tasks.tasks[0]).not.toHaveProperty("createdAt");
    expect(await toolOk(ctx, alex.key, "get_project", { projectId: pid })).not.toHaveProperty("phases");
  });

  it("get_task includes comments", async () => {
    const task = await mkTask("Discussed", alex);
    await toolOk(ctx, alex.key, "add_task_comment", { taskId: task.id, body: "Looks good" });
    const r = await toolOk(ctx, alex.key, "get_task", { taskId: task.id, includeComments: true });
    expect(r.comments.comments.map((c: { text: string }) => c.text)).toEqual(["Looks good"]);
  });

  it("filters by \"me\" and returns compact lists", async () => {
    await mkTask("Mine", alex);
    await mkTask("Sams", sam);
    const r = await toolOk(ctx, alex.key, "list_tasks", { projectId: pid, ownerId: "me", compact: true });
    expect(r.tasks.map((t: { title: string }) => t.title)).toEqual(["Mine"]);
    expect(r.tasks[0]).not.toHaveProperty("updatedAt");
  });

  it("lets a read-only key preview a move", async () => {
    const reader = await createApiKey(ctx, alex.cookie, { name: "Reader", readOnly: true });
    const tools = (await mcp(ctx, reader, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json().result.tools as { name: string }[];
    expect(tools.map((t) => t.name)).toContain("preview_project_move");
    const preview = await toolOk(ctx, reader, "preview_project_move", { projectId: pid, startDate: "2030-01-14", predictedEndDate: "2030-04-05" });
    expect(preview.changes.length).toBeGreaterThan(0);
  });
});
