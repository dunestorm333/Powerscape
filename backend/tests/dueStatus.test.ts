import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationListDTO, PinnedTaskDTO, TaskDTO } from "@powerscape/shared";
import { setWorkspaceTimezone } from "../src/services/workspaceTime.js";
import { runOverdueCheck } from "../src/services/overdueJob.js";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";
import type { TaskResultDTO } from "../src/services/taskService.js";

let ctx: TestContext;
let pid: number;
let phaseId: number;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-01-10T09:00:00.000Z"));
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  phaseId = ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}/phases` })).json() as { phases: { id: number }[] }).phases[0]!.id;
});
afterEach(async () => {
  vi.useRealTimers();
  setWorkspaceTimezone("UTC");
  await ctx.app.close();
});

async function mkTask(extra: Record<string, unknown> = {}, cookie = ctx.admin): Promise<TaskDTO> {
  const res = await as(ctx, cookie, {
    method: "POST",
    url: `/api/projects/${pid}/tasks`,
    payload: { phaseId, title: "T", startDate: "2030-01-07", dueDate: "2030-01-10", ...extra },
  });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as TaskResultDTO).task;
}
const get = async (id: number) => (await as(ctx, ctx.admin, { method: "GET", url: `/api/tasks/${id}` })).json() as TaskDTO;
const patch = (id: number, payload: Record<string, unknown>, cookie = ctx.admin) =>
  as(ctx, cookie, { method: "PATCH", url: `/api/tasks/${id}`, payload });
const pinned = async (cookie = ctx.admin) => (await as(ctx, cookie, { method: "GET", url: "/api/tasks/pinned" })).json() as PinnedTaskDTO[];
const notifications = async (cookie: string) =>
  ((await as(ctx, cookie, { method: "GET", url: "/api/notifications" })).json() as NotificationListDTO).notifications;

describe("due status", () => {
  it("is due today on the due date, overdue after it, and nothing before", async () => {
    const t = await mkTask({ dueDate: "2030-01-10" });
    expect((await get(t.id)).dueStatus).toBe("due_today");
    vi.setSystemTime(new Date("2030-01-11T00:00:01.000Z"));
    expect((await get(t.id)).dueStatus).toBe("overdue");
    vi.setSystemTime(new Date("2030-01-09T12:00:00.000Z"));
    expect((await get(t.id)).dueStatus).toBeNull();
  });

  it("shows nothing for a done task", async () => {
    const t = await mkTask({ dueDate: "2030-01-08" });
    expect((await get(t.id)).dueStatus).toBe("overdue");
    await patch(t.id, { status: "done" });
    expect((await get(t.id)).dueStatus).toBeNull();
  });

  it("uses the workspace time zone for the date boundary", async () => {
    const t = await mkTask({ dueDate: "2030-01-10" });
    vi.setSystemTime(new Date("2030-01-10T23:30:00.000Z"));
    expect((await get(t.id)).dueStatus).toBe("due_today");
    setWorkspaceTimezone("Pacific/Auckland"); // already 11 January there
    expect((await get(t.id)).dueStatus).toBe("overdue");
    setWorkspaceTimezone("America/Los_Angeles");
    expect((await get(t.id)).dueStatus).toBe("due_today");
  });

  it("filters the cross-project list", async () => {
    const late = await mkTask({ dueDate: "2030-01-08" });
    await mkTask({ dueDate: "2030-01-10" });
    const res = (await as(ctx, ctx.admin, { method: "GET", url: "/api/tasks?due=overdue" })).json() as TaskDTO[];
    expect(res.map((t) => t.id)).toEqual([late.id]);
  });
});

describe("overdue notification", () => {
  it("notifies the owner once, on the morning the task becomes overdue", async () => {
    const t = await mkTask({ dueDate: "2030-01-10" });
    expect(runOverdueCheck(ctx.db, new Date("2030-01-10T09:00:00.000Z")).notified).toEqual([]);
    const next = new Date("2030-01-11T06:00:00.000Z");
    expect(runOverdueCheck(ctx.db, next).notified).toEqual([t.id]);
    expect(runOverdueCheck(ctx.db, new Date("2030-01-12T06:00:00.000Z")).notified).toEqual([]);
    const n = (await notifications(ctx.admin)).filter((x) => x.type === "task_overdue");
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ entityId: t.id, payload: { taskTitle: "T", projectName: "Alpha", dueDate: "2030-01-10" } });
  });

  it("skips done tasks and tasks of paused or archived projects", async () => {
    const done = await mkTask({ dueDate: "2030-01-08" });
    await patch(done.id, { status: "done" });
    expect(runOverdueCheck(ctx.db, new Date("2030-01-11T06:00:00.000Z")).notified).toEqual([]);
    const open = await mkTask({ dueDate: "2030-01-08" });
    ctx.db.prepare("UPDATE projects SET status = 'on_hold' WHERE id = ?").run(pid);
    expect(runOverdueCheck(ctx.db, new Date("2030-01-11T06:00:00.000Z")).notified).toEqual([]);
    ctx.db.prepare("UPDATE projects SET status = 'active' WHERE id = ?").run(pid);
    expect(runOverdueCheck(ctx.db, new Date("2030-01-11T06:00:00.000Z")).notified).toEqual([open.id]);
  });

  it("follows the workspace time zone and never sends an at-risk warning", async () => {
    const t = await mkTask({ dueDate: "2030-01-10" });
    const now = new Date("2030-01-10T23:30:00.000Z");
    expect(runOverdueCheck(ctx.db, now).notified).toEqual([]);
    setWorkspaceTimezone("Pacific/Auckland");
    expect(runOverdueCheck(ctx.db, now).notified).toEqual([t.id]);
    expect((await notifications(ctx.admin)).map((n) => n.type)).toEqual(["task_overdue"]);
  });
});

describe("sub-tasks and due status", () => {
  it("have no due status and never trigger an overdue notification", async () => {
    const parent = await mkTask({ dueDate: "2030-01-08" });
    const child = (
      await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/tasks`, payload: { phaseId, parentId: parent.id, title: "Child" } })
    ).json() as TaskResultDTO;
    expect((await get(child.task.id)).dueStatus).toBeNull();
    expect((await get(parent.id)).dueStatus).toBe("overdue");
    expect(runOverdueCheck(ctx.db, new Date("2030-01-11T06:00:00.000Z")).notified).toEqual([parent.id]);
  });
});

describe("Do pins the task for its owner", () => {
  it("lists open Do tasks by due date, across projects, and drops them on done, move out and delete", async () => {
    const p2 = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
    const g2 = ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${p2}/phases` })).json() as { phases: { id: number }[] }).phases[0]!.id;
    const later = await mkTask({ quadrant: "do", dueDate: "2030-01-20" });
    const sooner = await mkTask({ quadrant: "do", dueDate: "2030-01-12" });
    const other = (
      await as(ctx, ctx.admin, {
        method: "POST",
        url: `/api/projects/${p2}/tasks`,
        payload: { phaseId: g2, title: "Other", startDate: "2030-01-07", dueDate: "2030-01-15", quadrant: "do" },
      })
    ).json() as TaskResultDTO;
    const backlog = await mkTask({ dueDate: "2030-01-11" });

    expect((await pinned()).map((t) => [t.id, t.projectName, t.dueStatus])).toEqual([
      [sooner.id, "Alpha", null],
      [other.task.id, "Beta", null],
      [later.id, "Alpha", null],
    ]);
    expect((await pinned()).map((t) => t.id)).not.toContain(backlog.id);

    await patch(sooner.id, { status: "done" });
    await patch(other.task.id, { quadrant: "backlog" });
    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${later.id}` });
    expect(await pinned()).toEqual([]);

    await patch(backlog.id, { quadrant: "do" });
    expect((await pinned()).map((t) => t.id)).toEqual([backlog.id]);
  });

  it("is per owner: reassigning moves the pin to the new owner", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: bob.id, role: "editor" } });
    const t = await mkTask({ quadrant: "do" });
    expect((await pinned()).map((x) => x.id)).toEqual([t.id]);
    expect(await pinned(bob.cookie)).toEqual([]);
    await patch(t.id, { ownerId: bob.id });
    expect(await pinned()).toEqual([]);
    expect((await pinned(bob.cookie)).map((x) => x.id)).toEqual([t.id]);
  });
});

describe("Delegate reassigns", () => {
  let bob: { cookie: string; id: number };
  beforeEach(async () => {
    bob = await createUser(ctx, "bob@example.com");
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: bob.id, role: "editor" } });
  });

  it("needs a different owner in the same request", async () => {
    const t = await mkTask();
    expect((await patch(t.id, { quadrant: "delegate" })).statusCode).toBe(400);
    expect((await patch(t.id, { quadrant: "delegate", ownerId: t.ownerId })).statusCode).toBe(400);
    expect(await get(t.id)).toMatchObject({ quadrant: "backlog", ownerId: t.ownerId });
  });

  it("moves the task, hands it over and notifies the new owner", async () => {
    const t = await mkTask({ quadrant: "do" });
    const res = await patch(t.id, { quadrant: "delegate", ownerId: bob.id });
    expect(res.statusCode).toBe(200);
    expect(await get(t.id)).toMatchObject({ quadrant: "delegate", ownerId: bob.id });
    const n = (await notifications(bob.cookie)).filter((x) => x.type === "task_delegated");
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ entityId: t.id, payload: { taskTitle: "T", projectName: "Alpha" } });
    expect(await pinned()).toEqual([]);
  });

  it("is one undo step that restores both quadrant and owner", async () => {
    const t = await mkTask({ quadrant: "do" });
    const { batchId } = (await (await patch(t.id, { quadrant: "delegate", ownerId: bob.id })).json()) as TaskResultDTO;
    const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${batchId}/undo` });
    expect(undo.statusCode).toBe(200);
    expect(await get(t.id)).toMatchObject({ quadrant: "do", ownerId: t.ownerId });
  });

  it("rejects an owner who is not a project member", async () => {
    const carol = await createUser(ctx, "carol@example.com");
    const t = await mkTask();
    expect((await patch(t.id, { quadrant: "delegate", ownerId: carol.id })).statusCode).toBe(400);
  });
});

describe("SLAs are gone", () => {
  it("has no SLA endpoint, table or task columns", async () => {
    expect((await as(ctx, ctx.admin, { method: "GET", url: "/api/sla-presets" })).statusCode).toBe(404);
    const tables = ctx.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[];
    expect(tables).not.toContain("quadrant_slas");
    const cols = (ctx.db.prepare("PRAGMA table_info(tasks)").all() as { name: string }[]).map((c) => c.name);
    expect(cols.filter((c) => c.startsWith("sla"))).toEqual([]);
  });
});
