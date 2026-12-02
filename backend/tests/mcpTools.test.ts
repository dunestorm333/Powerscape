import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ActivityPageDTO, PhaseListDTO, ProjectDetailDTO, TaskDTO } from "@powerscape/shared";
import { as, callTool, createApiKey, createPhase, createProject, createOutsider, createUser, mcp, setup, toolOk, type TestContext } from "./helpers.js";

// 2030-01-07 is a Monday.
type U = { cookie: string; id: number; key: string };
let ctx: TestContext;
let pid: number;
let general: number;
let adminKey: string;
let editor: U, viewer: U, outsider: U;

const req = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown, cookie = ctx.admin) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });

async function ok<T>(res: Promise<{ statusCode: number; body: string; json: () => unknown }>): Promise<T> {
  const r = await res;
  if (r.statusCode >= 300) throw new Error(`${r.statusCode}: ${r.body}`);
  return (r.body ? r.json() : undefined) as T;
}

async function mkTask(extra: Record<string, unknown> = {}, projectId = pid, phaseId = general, cookie = ctx.admin): Promise<TaskDTO> {
  return (await ok<{ task: TaskDTO }>(req("POST", `/api/projects/${projectId}/tasks`, { phaseId, title: "Build it", ...extra }, cookie))).task;
}
const patch = (id: number, body: object, cookie = ctx.admin) => ok<{ batchId: string }>(req("PATCH", `/api/tasks/${id}`, body, cookie));

async function user(email: string, role?: "viewer" | "editor" | "admin"): Promise<U> {
  const u = await createUser(ctx, email);
  if (role) await ok(req("POST", `/api/projects/${pid}/members`, { userId: u.id, role }));
  return { ...u, key: await createApiKey(ctx, u.cookie) };
}

/** The message a refused tool call shows. */
async function refusal(token: string, name: string, args: Record<string, unknown>): Promise<string> {
  const result = await callTool(ctx, token, name, args);
  expect(result.isError).toBe(true);
  return result.content[0]!.text;
}

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  general = (await ok<PhaseListDTO>(req("GET", `/api/projects/${pid}/phases`))).phases[0]!.id;
  adminKey = await createApiKey(ctx, ctx.admin);
  editor = await user("ed@example.com", "editor");
  viewer = await user("vi@example.com", "viewer");
  const out = await createOutsider(ctx, "out@example.com");
  outsider = { ...out, key: await createApiKey(ctx, out.cookie) };
});
afterEach(async () => {
  await ctx.app.close();
});

describe("what the MCP server never offers", () => {
  /** Admin-level tools the MCP server rules out, by name, whatever a future tool is called. */
  const DENYLIST = [
    "list_users", "get_user", "create_user", "update_user", "deactivate_user", "delete_user",
    "invite_user", "create_invitation", "resend_invitation", "revoke_invitation", "list_invitations",
    "send_password_reset", "reset_password", "change_password",
    "get_workspace_settings", "update_workspace_settings", "update_settings", "update_notification_settings",
    "configure_sso", "update_sso",
    "add_member", "add_project_member", "update_member", "update_project_member", "set_member_role", "remove_member", "remove_project_member",
    "list_api_keys", "create_api_key", "revoke_api_key",
    "delete_task", "delete_subtask", "delete_phase", "delete_project", "delete_tag", "delete_archived_task", "delete_archived_project",
    "eliminate_task", "eliminate", "undo", "undo_batch", "redo",
  ];
  /** Patterns for the same: anything that deletes, undoes, eliminates, or manages users, invitations, passwords, settings, SSO, members or keys. */
  const BANNED = [
    /delete/, /undo/, /redo/, /eliminat/, /purge/, /destroy/,
    /invit/, /password/, /api_?key/, /settings/, /\bsso\b|_sso|sso_/, /_users?\b|^users?_|^user$/,
    /^(add|remove|update|set|change)_(project_)?members?/, /member_role/, /deactivate/,
  ];

  it("lists no admin-level, delete or undo tool, even for a system admin", async () => {
    const tools = (await mcp(ctx, adminKey, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json().result.tools as { name: string }[];
    const names = tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(10);
    for (const name of names) {
      expect(DENYLIST).not.toContain(name);
      for (const pattern of BANNED) expect(name, `${name} matches ${pattern}`).not.toMatch(pattern);
    }
    // Reading members and subscribers is allowed; only managing them is not.
    expect(names).toContain("list_project_members");
  });
});

describe("access matches the app", () => {
  it("shows someone outside the workspace nothing of a project, with the app's messages", async () => {
    const task = await mkTask();
    const appMessage = (await req("GET", `/api/projects/${pid}`, undefined, outsider.cookie)).json().error;
    expect(appMessage).toBe("Project not found");

    const projects = await toolOk(ctx, outsider.key, "list_projects");
    expect(projects.projects).toEqual([]);
    expect(await refusal(outsider.key, "get_project", { projectId: pid })).toBe(appMessage);
    expect(await refusal(outsider.key, "list_phases", { projectId: pid })).toBe(appMessage);
    expect(await refusal(outsider.key, "list_tasks", { projectId: pid })).toBe(appMessage);
    expect(await refusal(outsider.key, "list_tasks", { phaseId: general })).toBe(appMessage);
    expect(await refusal(outsider.key, "get_task", { taskId: task.id })).toBe(appMessage);
    expect(await refusal(outsider.key, "list_project_members", { projectId: pid })).toBe(appMessage);
    expect(await refusal(outsider.key, "list_project_subscribers", { projectId: pid })).toBe(appMessage);
    expect(await refusal(outsider.key, "list_task_subscribers", { taskId: task.id })).toBe(appMessage);
    expect(await refusal(outsider.key, "list_schedule", { from: "2030-01-01", to: "2030-12-31", projectId: pid })).toBe(appMessage);
    expect(await refusal(outsider.key, "get_task_activity", { taskId: task.id })).toBe(appMessage);
    expect(await refusal(outsider.key, "get_project_activity", { projectId: pid })).toBe(appMessage);
    expect((await toolOk(ctx, outsider.key, "list_tasks")).tasks).toEqual([]);
    expect((await toolOk(ctx, outsider.key, "search", { query: "Build" })).tasks).toEqual([]);
    expect((await toolOk(ctx, outsider.key, "search", { query: "Alpha" })).projects).toEqual([]);
    const schedule = await toolOk(ctx, outsider.key, "list_schedule", { from: "2030-01-01", to: "2030-12-31" });
    expect(schedule).toMatchObject({ projects: [], phases: [] });
    // Missing things read as the app says them.
    expect(await refusal(adminKey, "get_task", { taskId: 9999 })).toBe("Task not found");
    expect(await refusal(adminKey, "list_tasks", { phaseId: 9999 })).toBe("Phase not found");
  });

  it("keeps each user's Personal Board to themselves, admins included", async () => {
    const samBoard = (await ok<ProjectDetailDTO>(req("GET", "/api/personal-project", undefined, outsider.cookie))).project.id;
    const column = (await ok<PhaseListDTO>(req("GET", `/api/projects/${samBoard}/phases`, undefined, outsider.cookie))).phases[0]!.id;
    const secret = await mkTask({ title: "Private plan" }, samBoard, column, outsider.cookie);

    const mine = await toolOk(ctx, outsider.key, "get_my_board");
    expect(mine).toMatchObject({ projectId: samBoard, columns: [{ id: column }], total: 1 });
    expect(mine.tasks[0]).toMatchObject({ id: secret.id, title: "Private plan", project: { id: samBoard, name: "Personal Board" } });

    for (const key of [adminKey, editor.key]) {
      expect(await refusal(key, "get_task", { taskId: secret.id })).toBe("Project not found");
      expect(await refusal(key, "list_tasks", { projectId: samBoard })).toBe("Project not found");
      expect(await refusal(key, "get_task_activity", { taskId: secret.id })).toBe("Project not found");
      expect((await toolOk(ctx, key, "get_my_board")).tasks).toEqual([]);
      expect((await toolOk(ctx, key, "search", { query: "Private" })).tasks).toEqual([]);
    }
  });

  it("lets a viewer read the project", async () => {
    await mkTask({ title: "Visible" });
    expect((await toolOk(ctx, viewer.key, "list_projects")).projects.map((p: { name: string }) => p.name)).toEqual(["Alpha"]);
    expect((await toolOk(ctx, viewer.key, "get_project", { projectId: pid })).project).toMatchObject({ name: "Alpha", myRole: "viewer" });
    expect((await toolOk(ctx, viewer.key, "list_tasks", { projectId: pid })).tasks.map((t: { title: string }) => t.title)).toEqual(["Visible"]);
  });
});

describe("read tools", () => {
  it("lists projects with filters, names and paging, and shows one in detail", async () => {
    const beta = await createProject(ctx, ctx.admin, "Beta", "2030-02-04", "2030-04-26", { ownerId: editor.id });
    await ok(req("POST", `/api/projects/${beta}/dependencies`, { predecessorId: pid, type: "FS", lagDays: 0 }));
    const all = await toolOk(ctx, adminKey, "list_projects");
    expect(all.projects.map((p: { name: string }) => p.name)).toEqual(["Alpha", "Beta"]);
    expect(all.projects[1]).toMatchObject({ owner: { id: editor.id, name: "ed" }, progress: { total: 0 }, myRole: "admin" });
    expect(all.dependencies).toEqual([expect.objectContaining({ predecessor: { id: pid, name: "Alpha" }, successor: { id: beta, name: "Beta" } })]);

    expect((await toolOk(ctx, adminKey, "list_projects", { query: "bet" })).projects.map((p: { id: number }) => p.id)).toEqual([beta]);
    expect((await toolOk(ctx, adminKey, "list_projects", { ownerId: editor.id })).projects.map((p: { id: number }) => p.id)).toEqual([beta]);
    const page = await toolOk(ctx, adminKey, "list_projects", { limit: 1 });
    expect(page).toMatchObject({ total: 2, nextOffset: 1 });
    expect((await toolOk(ctx, adminKey, "list_projects", { limit: 1, offset: 1 })).nextOffset).toBeNull();

    await ok(req("PATCH", `/api/projects/${beta}`, { status: "archived" }));
    expect((await toolOk(ctx, adminKey, "list_projects")).total).toBe(1);
    expect((await toolOk(ctx, adminKey, "list_projects", { includeArchived: true })).total).toBe(2);

    const detail = await toolOk(ctx, editor.key, "get_project", { projectId: pid });
    expect(detail.project).toMatchObject({ id: pid, name: "Alpha", myRole: "editor", owner: { name: "Ada Admin" } });
    expect(detail.members.map((m: { name: string; role: string }) => [m.name, m.role])).toEqual(
      expect.arrayContaining([["Ada Admin", "admin"], ["ed", "editor"], ["vi", "viewer"]]),
    );
    const members = await toolOk(ctx, editor.key, "list_project_members", { projectId: pid });
    expect(members.members).toHaveLength(3);
  });

  it("lists phases with dates, progress, blocked state and dependencies", async () => {
    const build = await createPhase(ctx, ctx.admin, pid, "Build", "2030-02-04", "2030-02-22");
    await ok(req("POST", `/api/phases/${build}/dependencies`, { predecessorId: general }));
    await mkTask();
    const { phases, dependencies } = await toolOk(ctx, viewer.key, "list_phases", { projectId: pid });
    expect(phases.map((p: { name: string }) => p.name)).toEqual(["General", "Build"]);
    // Linking it after General shifted Build to start after General ends.
    expect(phases[1]).toMatchObject({ startDate: "2030-04-01", endDate: "2030-04-19", isBlocked: true, waitingOn: [{ id: general, name: "General", direct: true }] });
    expect(phases[0]).toMatchObject({ progress: { done: 0, total: 1 }, taskCount: 1 });
    expect(dependencies).toEqual([{ id: expect.any(Number), predecessor: { id: general, name: "General" }, successor: { id: build, name: "Build" } }]);
  });

  it("lists tasks by phase, owner, tag, status and due status, with sub-tasks, and reads one", async () => {
    const build = await createPhase(ctx, ctx.admin, pid, "Build", "2030-02-04", "2030-02-22");
    const a = await mkTask({ title: "A", ownerId: editor.id, description: "Details" });
    const sub = await mkTask({ title: "A.1", parentId: a.id, description: "## Steps\n- one" });
    const bare = await mkTask({ title: "A.2", parentId: a.id });
    const b = await mkTask({ title: "B", status: "done" }, pid, build);
    const tag = (await ok<{ id: number }>(req("POST", "/api/tags", { name: "urgent", color: "#ff0000" }))).id;
    await ok(req("PUT", `/api/tasks/${a.id}/tags`, { tagIds: [tag] }));
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await patch(b.id, { reminderAt: `${yesterday}T09:00`, status: "todo" });

    const titles = async (args: Record<string, unknown>) => (await toolOk(ctx, viewer.key, "list_tasks", args)).tasks.map((t: { title: string }) => t.title);
    expect(await titles({ projectId: pid })).toEqual(["A", "B"]);
    expect(await titles({ phaseId: build })).toEqual(["B"]);
    expect(await titles({ ownerId: editor.id })).toEqual(["A"]);
    expect(await titles({ tagIds: [tag] })).toEqual(["A"]);
    expect(await titles({ due: "overdue" })).toEqual(["B"]);
    expect(await titles({ status: ["todo"], projectId: pid })).toEqual(["A", "B"]);
    // A matching sub-task whose parent doesn't match is listed on its own.
    expect(await titles({ ownerId: (await toolOk(ctx, adminKey, "whoami")).user.id })).toEqual(["A.1", "A.2", "B"]);
    expect(await refusal(viewer.key, "list_tasks", { projectId: 9999, phaseId: build })).toBe("That phase isn't in that project");

    const listed = (await toolOk(ctx, viewer.key, "list_tasks", { projectId: pid, limit: 1 }));
    expect(listed).toMatchObject({ total: 2, nextOffset: 1 });
    expect(listed.tasks[0]).toMatchObject({
      id: a.id,
      project: { id: pid, name: "Alpha" },
      phase: { id: general, name: "General" },
      owner: { id: editor.id, name: "ed" },
      tags: [{ id: tag, name: "urgent" }],
      hasDescription: true,
      subtasks: [
        { id: sub.id, title: "A.1", status: "todo", hasDescription: true },
        { id: bare.id, title: "A.2" },
      ],
    });
    expect(listed.tasks[0]).not.toHaveProperty("description");
    expect(listed.tasks[0].subtasks[0]).not.toHaveProperty("description");
    expect(listed.tasks[0].subtasks[1]).not.toHaveProperty("hasDescription");

    // Compact lists stay lean but still say which tasks and sub-tasks have a description to read.
    const compact = (await toolOk(ctx, viewer.key, "list_tasks", { projectId: pid, compact: true })).tasks[0];
    expect(compact).toMatchObject({ id: a.id, hasDescription: true, subtasks: [{ id: sub.id, hasDescription: true }, { id: bare.id }] });
    expect(compact.subtasks[1]).not.toHaveProperty("hasDescription");
    expect(compact.subtasks[0]).not.toHaveProperty("description");

    // get_task reads every sub-task's description, so a parent's detail held in its sub-tasks isn't missed.
    const one = await toolOk(ctx, viewer.key, "get_task", { taskId: a.id });
    expect(one.task).toMatchObject({
      id: a.id,
      description: "Details",
      subtasks: [
        { id: sub.id, description: "## Steps\n- one" },
        { id: bare.id, description: "" },
      ],
    });
    expect(one.task).not.toHaveProperty("hasDescription");
    expect(one.subscribers).toEqual([]);
  });

  it("reads the backlog, Pinned, tags, notifications, the Archived page, the schedule and search", async () => {
    const backlog = await ok<{ id: number }>(req("POST", "/api/backlog/tasks", { title: "Someday" }));
    const backlogged = await toolOk(ctx, viewer.key, "get_backlog");
    expect(backlogged.tasks).toEqual([expect.objectContaining({ id: backlog.id, title: "Someday", isBacklog: true, owner: null })]);

    const mine = await mkTask({ title: "Mine", ownerId: editor.id, reminderAt: "2030-01-09T10:00" }, pid, general);
    await patch(mine.id, { isPinned: true }, editor.cookie);
    expect((await toolOk(ctx, editor.key, "list_pinned_tasks")).tasks.map((t: { id: number }) => t.id)).toEqual([mine.id]);
    expect((await toolOk(ctx, viewer.key, "list_pinned_tasks")).tasks).toEqual([]);

    await ok(req("POST", "/api/tags", { name: "design", color: "#00ff00" }));
    expect((await toolOk(ctx, viewer.key, "list_tags")).tags).toEqual([expect.objectContaining({ name: "design" })]);

    const inbox = await toolOk(ctx, editor.key, "list_notifications");
    expect(inbox.unreadCount).toBeGreaterThan(0);
    expect(inbox.notifications[0]).toMatchObject({ type: "task_delegated", entityId: mine.id });
    expect((await toolOk(ctx, viewer.key, "list_notifications")).notifications).toEqual([]);

    const gone = await mkTask({ title: "Old" });
    await ok(req("POST", `/api/tasks/${gone.id}/archive`));
    const archived = await toolOk(ctx, viewer.key, "list_archived");
    expect(archived.tasks.items).toEqual([expect.objectContaining({ id: gone.id, title: "Old" })]);
    expect(archived.tasks.items[0]).not.toHaveProperty("canDelete");
    expect(archived.projects.items).toEqual([]);
    expect(await toolOk(ctx, viewer.key, "list_archived", { kind: "projects" })).not.toHaveProperty("tasks");

    const schedule = await toolOk(ctx, viewer.key, "list_schedule", { from: "2030-01-08", to: "2030-01-10" });
    expect(schedule.projects).toEqual([expect.objectContaining({ id: pid, name: "Alpha" })]);
    expect(schedule.phases).toEqual([expect.objectContaining({ id: general, project: { id: pid, name: "Alpha" } })]);
    expect(schedule.reminders).toEqual([expect.objectContaining({ task: { id: mine.id, name: "Mine" }, reminderAt: "2030-01-09T10:00" })]);
    expect((await toolOk(ctx, viewer.key, "list_schedule", { from: "2031-01-01", to: "2031-01-31" })).projects).toEqual([]);
    expect(await refusal(viewer.key, "list_schedule", { from: "2030-02-01", to: "2030-01-01" })).toMatch(/from must be on or before to/);

    const found = await toolOk(ctx, viewer.key, "search", { query: "mi" });
    expect(found.tasks.map((t: { id: number }) => t.id)).toEqual([mine.id]);
    const scoped = await toolOk(ctx, viewer.key, "search", { query: "", kinds: ["projects"] });
    expect(scoped.projects.map((p: { id: number }) => p.id)).toEqual([pid]);
    expect((await toolOk(ctx, viewer.key, "search", { query: "mi", completion: "open" })).tasks.map((t: { id: number }) => t.id)).toEqual([mine.id]);
    const complete = await toolOk(ctx, viewer.key, "search", { query: "mi", completion: "complete" });
    expect(complete.tasks).toEqual([]);
    expect(complete.members).toEqual([]);
  });

  it("lists project and task subscribers", async () => {
    const task = await mkTask();
    await ok(req("POST", `/api/projects/${pid}/subscribers`, { userId: viewer.id, role: "reviewer" }));
    expect((await toolOk(ctx, editor.key, "list_project_subscribers", { projectId: pid })).subscribers).toEqual([
      { id: expect.any(Number), user: { id: viewer.id, name: "vi" }, role: "reviewer" },
    ]);
    const forTask = await toolOk(ctx, editor.key, "list_task_subscribers", { taskId: task.id });
    expect(forTask.subscribers).toEqual([{ user: { id: viewer.id, name: "vi" }, role: "reviewer", inherited: true }]);
  });
});

describe("activity tools", () => {
  const restLog = (url: string) => ok<ActivityPageDTO>(req("GET", url));
  const withoutText = (page: { entries: { text: string }[] }) => page.entries.map(({ text: _text, ...e }) => e);

  it("return the app's task log entries, with undone state, sentences and paging", async () => {
    const task = await mkTask();
    const first = await patch(task.id, { status: "in_progress" });
    await ok(req("POST", `/api/audit/batches/${first.batchId}/undo`, {}));
    for (let i = 0; i < 31; i++) await patch(task.id, { title: `Title ${i}` });

    const rest = await restLog(`/api/tasks/${task.id}/activity`);
    const page1 = await toolOk(ctx, viewer.key, "get_task_activity", { taskId: task.id });
    expect(withoutText(page1)).toEqual(rest.entries);
    expect(page1).toMatchObject({ total: rest.total, nextCursor: rest.nextCursor });
    expect(page1.entries[0]).toMatchObject({ viaKey: null, text: "Ada Admin edited the title" });

    const page2 = await toolOk(ctx, viewer.key, "get_task_activity", { taskId: task.id, before: page1.nextCursor });
    expect(withoutText(page2)).toEqual((await restLog(`/api/tasks/${task.id}/activity?before=${page1.nextCursor}`)).entries);
    const undone = page2.entries.find((e: { batchId: string }) => e.batchId === first.batchId);
    expect(undone.undone).toMatchObject({ by: { name: "Ada Admin" } });
    expect(page2.nextCursor).toBeNull();
    expect(await refusal(viewer.key, "get_task_activity", { taskId: task.id, before: "abc" })).toMatch(/^before: /);
  });

  it("return the project log with Include tasks and a date range", async () => {
    const task = await mkTask();
    await patch(task.id, { status: "review" });
    await ok(req("PATCH", `/api/projects/${pid}`, { description: "Now with words" }));

    const plain = await toolOk(ctx, editor.key, "get_project_activity", { projectId: pid });
    expect(withoutText(plain)).toEqual((await restLog(`/api/projects/${pid}/activity`)).entries);
    expect(plain.entries.every((e: { subject: { type: string } }) => e.subject.type === "project")).toBe(true);

    const withTasks = await toolOk(ctx, editor.key, "get_project_activity", { projectId: pid, includeTasks: true });
    expect(withoutText(withTasks)).toEqual((await restLog(`/api/projects/${pid}/activity?includeTasks=1`)).entries);
    expect(withTasks.entries.some((e: { subject: { type: string; id: number } }) => e.subject.type === "task" && e.subject.id === task.id)).toBe(true);
    expect(withTasks.total).toBeGreaterThan(plain.total);

    // Everything was made today: a range ending yesterday is empty, one covering today is all of it.
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    expect(await toolOk(ctx, editor.key, "get_project_activity", { projectId: pid, includeTasks: true, until: yesterday })).toMatchObject({ entries: [], total: 0 });
    expect((await toolOk(ctx, editor.key, "get_project_activity", { projectId: pid, includeTasks: true, since: today, until: today })).total).toBe(withTasks.total);
    const future = new Date(Date.now() + 60_000).toISOString();
    expect((await toolOk(ctx, editor.key, "get_project_activity", { projectId: pid, since: future })).total).toBe(0);
    expect(await refusal(editor.key, "get_project_activity", { projectId: pid, since: "last week" })).toMatch(/^since: /);
    // The REST log takes the same range.
    expect((await restLog(`/api/projects/${pid}/activity?includeTasks=1&until=${yesterday}`)).total).toBe(0);
  });
});
