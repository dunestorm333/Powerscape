import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationListDTO, PinnedTaskDTO, TaskDTO } from "@powerscape/shared";
import { setWorkspaceTimezone } from "../src/services/workspaceTime.js";
import { runReminderCheck, startReminderJob } from "../src/services/reminderJob.js";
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
    payload: { phaseId, title: "T", ...extra },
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

describe("due status from the reminder", () => {
  it("is due today on the reminder's day, overdue once its time has passed, and nothing before", async () => {
    const t = await mkTask({ reminderAt: "2030-01-10T15:00" }); // now: 09:00 on the 10th
    expect((await get(t.id)).dueStatus).toBe("due_today");
    vi.setSystemTime(new Date("2030-01-10T15:00:00.000Z"));
    expect((await get(t.id)).dueStatus).toBe("overdue");
    vi.setSystemTime(new Date("2030-01-11T00:00:01.000Z"));
    expect((await get(t.id)).dueStatus).toBe("overdue");
    vi.setSystemTime(new Date("2030-01-09T23:59:00.000Z"));
    expect((await get(t.id)).dueStatus).toBeNull();
  });

  it("shows nothing for a task without a reminder, a done task, or after the reminder is cleared", async () => {
    const none = await mkTask();
    expect(none.reminderAt).toBeNull();
    expect((await get(none.id)).dueStatus).toBeNull();
    const t = await mkTask({ reminderAt: "2030-01-08T09:00" });
    expect((await get(t.id)).dueStatus).toBe("overdue");
    await patch(t.id, { status: "done" });
    expect((await get(t.id)).dueStatus).toBeNull();
    await patch(t.id, { status: "todo" });
    expect((await get(t.id)).dueStatus).toBe("overdue");
    await patch(t.id, { reminderAt: null });
    expect(await get(t.id)).toMatchObject({ reminderAt: null, dueStatus: null });
  });

  it("uses the workspace time zone across the date boundary", async () => {
    const t = await mkTask({ reminderAt: "2030-01-11T08:00" });
    vi.setSystemTime(new Date("2030-01-10T23:30:00.000Z"));
    expect((await get(t.id)).dueStatus).toBeNull(); // still the 10th in UTC
    setWorkspaceTimezone("Pacific/Auckland"); // 12:30 on the 11th there, after the 08:00 reminder
    expect((await get(t.id)).dueStatus).toBe("overdue");
    setWorkspaceTimezone("America/Los_Angeles"); // 15:30 on the 10th
    expect((await get(t.id)).dueStatus).toBeNull();
    vi.setSystemTime(new Date("2030-01-11T10:00:00.000Z")); // 02:00 on the 11th in Los Angeles
    expect((await get(t.id)).dueStatus).toBe("due_today");
  });

  it("filters the cross-project list", async () => {
    const late = await mkTask({ reminderAt: "2030-01-08T09:00" });
    await mkTask({ reminderAt: "2030-01-10T23:00" });
    await mkTask();
    const overdue = (await as(ctx, ctx.admin, { method: "GET", url: "/api/tasks?due=overdue" })).json() as TaskDTO[];
    expect(overdue.map((t) => t.id)).toEqual([late.id]);
    const today = (await as(ctx, ctx.admin, { method: "GET", url: "/api/tasks?due=due_today" })).json() as TaskDTO[];
    expect(today).toHaveLength(1);
  });
});

describe("reminder notification", () => {
  const reminders = async (cookie = ctx.admin) => (await notifications(cookie)).filter((x) => x.type === "task_reminder");

  it("notifies the owner once, when the reminder time is reached", async () => {
    const t = await mkTask({ reminderAt: "2030-01-10T10:30" });
    expect(runReminderCheck(ctx.db, new Date("2030-01-10T10:29:00.000Z")).notified).toEqual([]);
    expect(runReminderCheck(ctx.db, new Date("2030-01-10T10:30:00.000Z")).notified).toEqual([t.id]);
    expect(runReminderCheck(ctx.db, new Date("2030-01-10T10:31:00.000Z")).notified).toEqual([]);
    expect(runReminderCheck(ctx.db, new Date("2030-01-12T06:00:00.000Z")).notified).toEqual([]);
    const n = await reminders();
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({
      entityType: "task",
      entityId: t.id,
      payload: { taskId: t.id, taskTitle: "T", projectName: "Alpha", reminderAt: "2030-01-10T10:30", isPersonal: false },
    });
    // Firing is not a user edit: the task is untouched and its creation can still be undone.
    expect((await get(t.id)).updatedAt).toBe(t.updatedAt);
  });

  it("goes to the task's owner, not the person who set it", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: bob.id, role: "editor" } });
    await mkTask({ reminderAt: "2030-01-10T09:30", ownerId: bob.id });
    runReminderCheck(ctx.db, new Date("2030-01-10T09:30:00.000Z"));
    expect(await reminders(bob.cookie)).toHaveLength(1);
    expect(await reminders(ctx.admin)).toHaveLength(0);
  });

  it("skips tasks without a reminder, done tasks, sub-tasks and paused, archived or completed projects", async () => {
    await mkTask();
    const done = await mkTask({ reminderAt: "2030-01-08T09:00" });
    await patch(done.id, { status: "done" });
    const parent = await mkTask();
    ctx.db.prepare("INSERT INTO tasks (project_id, phase_id, parent_id, owner_id, title, reminder_at) VALUES (?, ?, ?, 1, 's', '2030-01-08T09:00')").run(pid, phaseId, parent.id);
    const now = new Date("2030-01-11T06:00:00.000Z");
    expect(runReminderCheck(ctx.db, now).notified).toEqual([]);

    const open = await mkTask({ reminderAt: "2030-01-08T09:00" });
    for (const status of ["on_hold", "archived", "completed"]) {
      ctx.db.prepare("UPDATE projects SET status = ? WHERE id = ?").run(status, pid);
      expect(runReminderCheck(ctx.db, now).notified).toEqual([]);
    }
    ctx.db.prepare("UPDATE projects SET status = 'active' WHERE id = ?").run(pid);
    expect(runReminderCheck(ctx.db, now).notified).toEqual([open.id]);
  });

  it("is armed again when the reminder changes after it fired", async () => {
    const t = await mkTask({ reminderAt: "2030-01-10T09:00" });
    expect(runReminderCheck(ctx.db, new Date("2030-01-10T09:00:00.000Z")).notified).toEqual([t.id]);
    // Setting the very same value is not a change.
    await patch(t.id, { reminderAt: "2030-01-10T09:00" });
    expect(runReminderCheck(ctx.db, new Date("2030-01-10T09:05:00.000Z")).notified).toEqual([]);
    await patch(t.id, { reminderAt: "2030-01-10T12:00" });
    expect(runReminderCheck(ctx.db, new Date("2030-01-10T11:59:00.000Z")).notified).toEqual([]);
    expect(runReminderCheck(ctx.db, new Date("2030-01-10T12:00:00.000Z")).notified).toEqual([t.id]);
    // Clearing and setting the same value again also arms it.
    await patch(t.id, { reminderAt: null });
    await patch(t.id, { reminderAt: "2030-01-10T12:00" });
    expect(runReminderCheck(ctx.db, new Date("2030-01-10T12:01:00.000Z")).notified).toEqual([t.id]);
    expect(await reminders()).toHaveLength(3);
  });

  it("stays fired when an undo restores a snapshot that predates the notification", async () => {
    const t = await mkTask({ reminderAt: "2030-01-10T09:00" });
    const edit = (await (await patch(t.id, { title: "Renamed" })).json()) as TaskResultDTO;
    expect(runReminderCheck(ctx.db, new Date("2030-01-10T09:00:00.000Z")).notified).toEqual([t.id]);
    // The undo is refused if the row changed; firing does not touch it, so it works and doesn't re-arm.
    expect((await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${edit.batchId}/undo` })).statusCode).toBe(200);
    expect(runReminderCheck(ctx.db, new Date("2030-01-10T09:10:00.000Z")).notified).toEqual([]);
  });

  it("follows the workspace time zone", async () => {
    const t = await mkTask({ reminderAt: "2030-01-11T08:00" });
    const now = new Date("2030-01-10T23:30:00.000Z");
    expect(runReminderCheck(ctx.db, now).notified).toEqual([]);
    setWorkspaceTimezone("Pacific/Auckland"); // 12:30 on the 11th there
    expect(runReminderCheck(ctx.db, now).notified).toEqual([t.id]);
    expect((await notifications(ctx.admin)).map((n) => n.type)).toEqual(["task_reminder"]);
  });

  it("has no overdue notification any more", async () => {
    await mkTask({ reminderAt: "2030-01-08T09:00" });
    runReminderCheck(ctx.db, new Date("2030-01-12T06:00:00.000Z"));
    expect((await notifications(ctx.admin)).map((n) => n.type)).not.toContain("task_overdue");
  });

  it("runs on a timer through the job", async () => {
    const t = await mkTask({ reminderAt: "2030-01-10T09:30" });
    let tick: () => void = () => {};
    let clock = new Date("2030-01-10T09:00:00.000Z");
    const stop = startReminderJob(ctx.db, { now: () => clock, setInterval: (fn) => ((tick = fn), 1), clearInterval: () => {} });
    expect(await reminders()).toHaveLength(0);
    clock = new Date("2030-01-10T09:30:00.000Z");
    tick();
    expect((await reminders()).map((n) => n.entityId)).toEqual([t.id]);
    stop();
  });
});

describe("sub-tasks and due status", () => {
  it("have no due status or reminder", async () => {
    const parent = await mkTask({ reminderAt: "2030-01-08T09:00" });
    const child = (
      await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/tasks`, payload: { phaseId, parentId: parent.id, title: "Child" } })
    ).json() as TaskResultDTO;
    expect((await get(child.task.id)).dueStatus).toBeNull();
    expect((await get(parent.id)).dueStatus).toBe("overdue");
    expect(runReminderCheck(ctx.db, new Date("2030-01-11T06:00:00.000Z")).notified).toEqual([parent.id]);
  });
});

describe("Do pins the task for its owner", () => {
  it("lists open Do tasks by reminder (none last), across projects, and drops them on done, move out and delete", async () => {
    const p2 = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
    const g2 = ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${p2}/phases` })).json() as { phases: { id: number }[] }).phases[0]!.id;
    const later = await mkTask({ quadrant: "do", reminderAt: "2030-01-20T09:00" });
    const unscheduled = await mkTask({ quadrant: "do" });
    const sooner = await mkTask({ quadrant: "do", reminderAt: "2030-01-12T09:00" });
    const other = (
      await as(ctx, ctx.admin, {
        method: "POST",
        url: `/api/projects/${p2}/tasks`,
        payload: { phaseId: g2, title: "Other", reminderAt: "2030-01-15T09:00", quadrant: "do" },
      })
    ).json() as TaskResultDTO;
    const backlog = await mkTask({ reminderAt: "2030-01-11T09:00" });

    expect((await pinned()).map((t) => [t.id, t.projectName, t.dueStatus])).toEqual([
      [sooner.id, "Alpha", null],
      [other.task.id, "Beta", null],
      [later.id, "Alpha", null],
      [unscheduled.id, "Alpha", null],
    ]);
    expect((await pinned()).map((t) => t.id)).not.toContain(backlog.id);

    await patch(sooner.id, { status: "done" });
    await patch(other.task.id, { quadrant: "backlog" });
    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/tasks/${later.id}` });
    await patch(unscheduled.id, { quadrant: "eliminate" });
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
