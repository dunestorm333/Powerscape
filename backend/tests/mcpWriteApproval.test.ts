import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { as, callTool, createApiKey, createProject, createUser, setup, toolOk, value, type TestContext } from "./helpers.js";

// Other users' tasks need a separate approval: the first call changes nothing and
// returns a summary grouped by owner with a confirmation token; only the token applies it.

type U = { cookie: string; id: number; key: string };
let ctx: TestContext;
let alex: U, sam: U, pat: U;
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

const status = (id: number) => value<string>(ctx.db`SELECT status FROM tasks WHERE id = ${id}`);

/** A call that must come back asking for approval; returns its structured result. */
async function needsApproval(token: string, name: string, args: Record<string, unknown>) {
  const result = await callTool(ctx, token, name, args);
  expect(result.isError, result.content[0]?.text).toBeUndefined();
  expect(result.structuredContent).toMatchObject({ approvalRequired: true, applied: false, confirmation: expect.stringMatching(/^psc_/) });
  return { ...result.structuredContent, text: result.content[0]!.text };
}

beforeEach(async () => {
  ctx = await setup();
  alex = await user("alex@example.com");
  sam = await user("sam@example.com");
  pat = await user("pat@example.com");
  pid = await createProject(ctx, alex.cookie, "Alpha", "2030-01-07", "2030-03-29");
  general = (await ok<PhaseListDTO>(req("GET", `/api/projects/${pid}/phases`, undefined, alex.cookie))).phases[0]!.id;
  for (const u of [sam, pat]) await ok(req("POST", `/api/projects/${pid}/members`, { userId: u.id, role: "editor" }, alex.cookie));
});
afterEach(async () => {
  await ctx.app.close();
});

describe("a change to another user's task", () => {
  it("changes nothing and returns a summary grouped by owner with a token, then applies once with it", async () => {
    const task = await mkTask("Sam's report", sam);
    const asked = await needsApproval(alex.key, "update_task", { taskId: task.id, status: "in_progress" });
    expect(asked.summary).toEqual({
      totalTasks: 1,
      byOwner: [{ owner: { id: sam.id, name: "sam" }, count: 1, titles: ["Sam's report"] }],
      change: "Set status to In progress.",
    });
    expect(asked.text).toContain("Show this summary to the user and wait for their reply");
    expect(asked.text).toContain("does not count");
    expect(await status(task.id)).toBe("todo");
    expect(await value(ctx.db`SELECT COUNT(*) FROM audit_log WHERE entity_type = 'task' AND entity_id = ${task.id} AND action = 'task_updated'`)).toBe(0);

    const applied = await toolOk(ctx, alex.key, "update_task", { taskId: task.id, status: "in_progress", confirmation: asked.confirmation });
    expect(applied.task.status).toBe("in_progress");
    expect(await status(task.id)).toBe("in_progress");

    // Used once: the same token again is refused, with a fresh summary and token.
    const again = await needsApproval(alex.key, "update_task", { taskId: task.id, status: "in_progress", confirmation: asked.confirmation });
    expect(again.confirmationRefused).toBe("That confirmation token has already been used.");
    expect(again.confirmation).not.toBe(asked.confirmation);
  });

  it("covers sub-tasks, tags, links, nesting, subscriber overrides, archiving and reassigning", async () => {
    const mine = await mkTask("Alex's task", alex);
    const samsSub = await mkTask("Sam's part", sam, { parentId: mine.id });
    const samsTask = await mkTask("Sam's task", sam);
    const tag = await ok<{ id: number }>(req("POST", "/api/tags", { name: "urgent", color: "#ff0000" }, alex.cookie));

    await needsApproval(alex.key, "update_task", { taskId: samsSub.id, title: "Renamed" });
    await needsApproval(alex.key, "set_task_tags", { taskId: samsTask.id, tagIds: [tag.id] });
    await needsApproval(alex.key, "link_tasks", { taskId: mine.id, targetId: samsTask.id });
    await needsApproval(alex.key, "nest_task", { taskId: mine.id, parentId: samsTask.id });
    await needsApproval(alex.key, "promote_task", { taskId: samsSub.id });
    await needsApproval(alex.key, "set_task_subscriber", { taskId: samsTask.id, userId: pat.id, role: "notify" });
    await needsApproval(alex.key, "archive_task", { taskId: samsTask.id });
    await needsApproval(alex.key, "update_task", { taskId: samsTask.id, ownerId: alex.id });
    // Archiving my own task would archive Sam's sub-task under it: found from what the call changes.
    const own = await needsApproval(alex.key, "archive_task", { taskId: mine.id });
    expect(own.summary.byOwner).toEqual([{ owner: { id: sam.id, name: "sam" }, count: 1, titles: ["Sam's part"] }]);

    expect(await ctx.db`SELECT id, title, owner_id, parent_id, archived_at FROM tasks ORDER BY id`).toEqual([
      { id: mine.id, title: "Alex's task", owner_id: alex.id, parent_id: null, archived_at: null },
      { id: samsSub.id, title: "Sam's part", owner_id: sam.id, parent_id: mine.id, archived_at: null },
      { id: samsTask.id, title: "Sam's task", owner_id: sam.id, parent_id: null, archived_at: null },
    ]);
    expect(await value(ctx.db`SELECT COUNT(*) FROM task_tags`)).toBe(0);
    expect(await value(ctx.db`SELECT COUNT(*) FROM task_subscribers`)).toBe(0);
  });

  it("refuses an expired token, another key's, a different change's, and one whose owners changed", async () => {
    const task = await mkTask("Sam's report", sam);
    const args = { taskId: task.id, status: "review" };

    const expired = await needsApproval(alex.key, "update_task", args);
    await ctx.db`UPDATE mcp_confirmations SET expires_at = now() - interval '1 minute'`;
    expect((await needsApproval(alex.key, "update_task", { ...args, confirmation: expired.confirmation })).confirmationRefused).toBe(
      "That confirmation token has expired.",
    );

    const other = await needsApproval(alex.key, "update_task", args);
    const secondKey = await createApiKey(ctx, alex.cookie, { name: "Other client" });
    expect((await needsApproval(secondKey, "update_task", { ...args, confirmation: other.confirmation })).confirmationRefused).toBe(
      "That confirmation token isn't one this API key was given.",
    );
    // Nor does Sam's own key get to use it (it isn't needed there anyway).
    expect((await toolOk(ctx, sam.key, "update_task", { taskId: task.id, title: "Sam's report", confirmation: other.confirmation })).task.status).toBe("todo");

    const different = await needsApproval(alex.key, "update_task", args);
    const refused = await needsApproval(alex.key, "update_task", { taskId: task.id, status: "done", confirmation: different.confirmation });
    expect(refused.confirmationRefused).toMatch(/^That confirmation token was for a different change/);
    const otherTool = await needsApproval(alex.key, "archive_task", { taskId: task.id, confirmation: different.confirmation });
    expect(otherTool.confirmationRefused).toMatch(/different change/);

    const handedOver = await needsApproval(alex.key, "update_task", args);
    await ok(req("PATCH", `/api/tasks/${task.id}`, { ownerId: pat.id }, sam.cookie));
    const now = await needsApproval(alex.key, "update_task", { ...args, confirmation: handedOver.confirmation });
    expect(now.confirmationRefused).toMatch(/owners have changed/);
    expect(now.summary.byOwner).toEqual([{ owner: { id: pat.id, name: "pat" }, count: 1, titles: ["Sam's report"] }]);

    expect(await status(task.id)).toBe("todo");
    // The fresh token from the last summary still works.
    expect((await toolOk(ctx, alex.key, "update_task", { ...args, confirmation: now.confirmation })).task.status).toBe("review");
  });

  it("reads a bulk change as one summary per owner, and applies it all with one token", async () => {
    const sams = [await mkTask("S1", sam), await mkTask("S2", sam), await mkTask("S3", sam)];
    const pats = [await mkTask("P1", pat), await mkTask("P2", pat)];
    const mine = await mkTask("A1", alex);
    const taskIds = [...sams, ...pats, mine].map((t) => t.id);

    const asked = await needsApproval(alex.key, "update_tasks", { taskIds, changes: { status: "in_progress" } });
    expect(asked.summary.totalTasks).toBe(5);
    expect(asked.summary.byOwner).toEqual([
      { owner: { id: sam.id, name: "sam" }, count: 3, titles: ["S1", "S2", "S3"] },
      { owner: { id: pat.id, name: "pat" }, count: 2, titles: ["P1", "P2"] },
    ]);
    expect(asked.text).toContain("3 tasks owned by sam (“S1”, “S2”, “S3”) and 2 tasks owned by pat (“P1”, “P2”)");
    expect(await value(ctx.db`SELECT COUNT(*) FROM tasks WHERE status <> 'todo'`)).toBe(0);

    const applied = await toolOk(ctx, alex.key, "update_tasks", { taskIds, changes: { status: "in_progress" }, confirmation: asked.confirmation });
    expect(applied.batchIds).toHaveLength(6);
    expect(await value(ctx.db`SELECT COUNT(*) FROM tasks WHERE status = 'in_progress'`)).toBe(6);
  });
});

describe("own and unowned tasks", () => {
  it("need no approval", async () => {
    const mine = await mkTask("Mine", alex);
    expect((await toolOk(ctx, alex.key, "update_task", { taskId: mine.id, status: "in_progress", isPinned: true })).task).toMatchObject({ status: "in_progress", isPinned: true });
    expect((await toolOk(ctx, alex.key, "create_task", { projectId: pid, phaseId: general, parentId: mine.id, title: "Step" })).task.parentId).toBe(mine.id);
    expect((await toolOk(ctx, alex.key, "archive_task", { taskId: mine.id })).archived).toBe(true);
    expect((await toolOk(ctx, alex.key, "archive_task", { taskId: mine.id, restore: true })).restored).toBe(true);

    const backlog = await toolOk(ctx, sam.key, "get_backlog", {});
    const created = await toolOk(ctx, sam.key, "create_task", { projectId: backlog.projectId, phaseId: backlog.phaseId, title: "Someone, someday" });
    // Sam hands it to nobody: their own task.
    expect((await toolOk(ctx, sam.key, "update_task", { taskId: created.task.id, ownerId: null })).task.owner).toBeNull();
    // Now unowned: anyone may change it without approval.
    expect((await toolOk(ctx, alex.key, "update_task", { taskId: created.task.id, title: "Picked up", ownerId: alex.id })).task.title).toBe("Picked up");
    expect(await value(ctx.db`SELECT COUNT(*) FROM mcp_confirmations`)).toBe(0);
  });

  it("lets a user reorder their own task among other users' tasks", async () => {
    await mkTask("Sam's first", sam);
    await mkTask("Sam's second", sam);
    const mine = await mkTask("Mine", alex);
    const moved = await toolOk(ctx, alex.key, "update_task", { taskId: mine.id, orderIndex: 0 });
    expect(moved.task.orderIndex).toBe(0);
    expect(await value(ctx.db`SELECT order_index FROM tasks WHERE title = 'Sam''s second'`)).toBe(2);
  });
});
