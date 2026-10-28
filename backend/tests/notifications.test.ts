import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { NotificationDTO, NotificationListDTO, PhaseDTO, PhaseListDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";
import type { UserRow } from "../src/services/authService.js";
import { dryRun } from "../src/services/phaseSchedule.js";
import { updateTask, type TaskResultDTO } from "../src/services/taskService.js";

// 2030-01-07 is a Monday.
let ctx: TestContext;
let pid: number;
type U = { cookie: string; id: number };
let editor: U, sam: U, tia: U;

const req = (method: "GET" | "POST" | "DELETE" | "PATCH", url: string, cookie = ctx.admin, payload?: unknown) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
const undo = async (batchId: string, cookie = ctx.admin) => {
  const res = await req("POST", `/api/audit/batches/${batchId}/undo`, cookie, {});
  if (res.statusCode !== 200) throw new Error(res.body);
  return (res.json() as { batchId: string }).batchId;
};
async function addMember(projectId: number, userId: number, role: "viewer" | "editor" | "admin") {
  const res = await req("POST", `/api/projects/${projectId}/members`, ctx.admin, { userId, role });
  if (res.statusCode !== 200) throw new Error(res.body);
}
async function addStakeholder(projectId: number, userId: number, role = "notify") {
  const res = await req("POST", `/api/projects/${projectId}/stakeholders`, ctx.admin, { userId, role });
  if (res.statusCode !== 201) throw new Error(res.body);
}
async function inbox(user: U, query = ""): Promise<NotificationListDTO> {
  const res = await req("GET", `/api/notifications${query}`, user.cookie);
  if (res.statusCode !== 200) throw new Error(res.body);
  return res.json() as NotificationListDTO;
}
const types = async (user: U) => (await inbox(user)).notifications.map((n) => [n.type, n.entityType, n.entityId]);
const allRows = () => ctx.db.prepare("SELECT COUNT(*) FROM notifications").pluck().get() as number;
const adminRow = () => ctx.db.prepare("SELECT * FROM users WHERE email = 'admin@example.com'").get() as UserRow;
const adminId = () => adminRow().id;

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  editor = await createUser(ctx, "ed@example.com");
  sam = await createUser(ctx, "sam@example.com");
  tia = await createUser(ctx, "tia@example.com");
  await addMember(pid, editor.id, "editor");
});
afterEach(async () => {
  await ctx.app.close();
});

describe("project milestone notifications", () => {
  it("notifies stakeholders once when a project starts and when it completes, not the person who did it", async () => {
    await addStakeholder(pid, sam.id);
    await addStakeholder(pid, editor.id, "reviewer");
    expect((await req("PATCH", `/api/projects/${pid}`, editor.cookie, { status: "active" })).statusCode).toBe(200);
    expect(await types(sam)).toEqual([["project_started", "project", pid]]);
    expect(await types(editor)).toEqual([]);
    expect((await inbox(sam)).notifications[0]!.payload).toEqual({ projectId: pid, projectName: "Alpha" });

    // Saving the same status again isn't a new event.
    await req("PATCH", `/api/projects/${pid}`, editor.cookie, { status: "active", name: "Alpha 2" });
    await req("PATCH", `/api/projects/${pid}`, ctx.admin, { status: "completed" });
    await req("PATCH", `/api/projects/${pid}`, ctx.admin, { status: "completed" });
    expect(await types(sam)).toEqual([
      ["project_completed", "project", pid],
      ["project_started", "project", pid],
    ]);
    expect(await types(editor)).toEqual([["project_completed", "project", pid]]);
    // Owners/members who aren't stakeholders aren't told about project milestones.
    expect((await inbox({ cookie: ctx.admin, id: adminId() })).notifications).toEqual([]);
  });

  it("resuming from on hold or reopening isn't 'started'", async () => {
    await addStakeholder(pid, sam.id);
    await req("PATCH", `/api/projects/${pid}`, ctx.admin, { status: "on_hold" });
    await req("PATCH", `/api/projects/${pid}`, ctx.admin, { status: "active" });
    expect(await types(sam)).toEqual([]);
  });

  it("notifies stakeholders of projects delayed by auto-shift, not of the project the user moved", async () => {
    const b = await createProject(ctx, ctx.admin, "Beta", "2030-03-11", "2030-04-30");
    const c = await createProject(ctx, ctx.admin, "Gamma", "2030-07-01", "2030-07-31");
    await req("POST", `/api/projects/${b}/dependencies`, ctx.admin, { predecessorId: pid, type: "FS", lagDays: 0 });
    await req("POST", `/api/projects/${c}/dependencies`, ctx.admin, { predecessorId: b, type: "FS", lagDays: 0 });
    await addStakeholder(pid, tia.id);
    await addStakeholder(b, sam.id);
    await addStakeholder(c, sam.id, "cc");

    // A preview writes nothing.
    await req("POST", `/api/projects/${pid}/move/preview`, ctx.admin, { startDate: "2030-01-21", predictedEndDate: "2030-04-12" });
    expect(allRows()).toBe(0);

    const moved = await req("POST", `/api/projects/${pid}/move`, ctx.admin, { startDate: "2030-01-21", predictedEndDate: "2030-04-12" });
    expect(moved.statusCode).toBe(200);
    const moveBody = moved.json() as { changes: { projectId: number }[]; batchId: string };
    expect(moveBody.changes.map((c) => c.projectId)).toEqual([pid, b]);
    expect(await types(sam)).toEqual([["project_delayed", "project", b]]);
    expect(await types(tia)).toEqual([]);
    expect((await inbox(sam)).notifications[0]!.payload).toMatchObject({
      projectId: b,
      projectName: "Beta",
      oldStart: "2030-04-01", // already pushed when the link was added
      newStart: "2030-04-15",
      causeProjectId: pid,
      causeProjectName: "Alpha",
    });

    // Undo isn't a new delay.
    await undo(moveBody.batchId);
    expect((await inbox(sam)).notifications).toHaveLength(1);
  });

  it("a new dependency that pushes its successor notifies the successor's stakeholders", async () => {
    const b = await createProject(ctx, ctx.admin, "Beta", "2030-02-04", "2030-04-30");
    await addStakeholder(b, sam.id);
    const res = await req("POST", `/api/projects/${b}/dependencies`, ctx.admin, { predecessorId: pid, type: "FS", lagDays: 0 });
    expect(res.statusCode).toBe(201);
    expect(await types(sam)).toEqual([["project_delayed", "project", b]]);
  });
});

describe("phase unblocked ('you can start') notifications", () => {
  let A: number;
  let B: number;
  const mkTask = async (phaseId: number, extra: Record<string, unknown> = {}) => {
    const res = await req("POST", `/api/projects/${pid}/tasks`, ctx.admin, { phaseId, title: "T", startDate: "2030-01-21", dueDate: "2030-01-25", ...extra });
    if (res.statusCode !== 201) throw new Error(res.body);
    return (res.json() as TaskResultDTO).task;
  };
  beforeEach(async () => {
    A = ((await req("GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).phases[0]!.id;
    B = ((await req("POST", `/api/projects/${pid}/phases`, ctx.admin, { name: "Build", startDate: "2030-01-21" })).json() as PhaseDTO).id;
    await addMember(pid, sam.id, "editor");
  });

  it("tells the owners of the unblocked phase's open tasks, once, on the forward action only", async () => {
    const a1 = await mkTask(A, { startDate: "2030-01-07", dueDate: "2030-01-11" });
    await mkTask(B, { ownerId: editor.id });
    await mkTask(B, { ownerId: editor.id });
    await mkTask(B, { ownerId: sam.id });
    await mkTask(B, { ownerId: adminId() });
    await req("POST", `/api/phases/${B}/dependencies`, ctx.admin, { predecessorId: A });

    const done = (await req("PATCH", `/api/tasks/${a1.id}`, ctx.admin, { status: "done" })).json() as TaskResultDTO;
    expect(await types(editor)).toEqual([["phase_unblocked", "phase", B]]);
    expect(await types(sam)).toEqual([["phase_unblocked", "phase", B]]);
    // The person who completed the predecessor isn't notified about their own action.
    expect(await types({ cookie: ctx.admin, id: adminId() })).toEqual([]);
    expect((await inbox(editor)).notifications[0]!.payload).toEqual({
      projectId: pid,
      projectName: "Alpha",
      phaseId: B,
      phaseName: "Build",
      batchId: done.batchId,
    });

    // Undo re-blocks; redo restores the earlier unblocking: neither notifies.
    const undone = await undo(done.batchId);
    await undo(undone);
    expect(allRows()).toBe(2);

    // Re-blocking and unblocking again by a forward action is a new event.
    await req("PATCH", `/api/tasks/${a1.id}`, ctx.admin, { status: "in_progress" });
    await req("PATCH", `/api/tasks/${a1.id}`, ctx.admin, { status: "done" });
    expect(await types(editor)).toHaveLength(2);
  });

  it("doesn't notify from a dry-run preview of an unblocking change", async () => {
    const a1 = await mkTask(A, { startDate: "2030-01-07", dueDate: "2030-01-11" });
    await mkTask(B, { ownerId: editor.id });
    await req("POST", `/api/phases/${B}/dependencies`, ctx.admin, { predecessorId: A });
    const preview = dryRun(ctx.db, () => updateTask(ctx.db, adminRow(), a1.id, { status: "done" }));
    expect(preview.phases.find((p) => p.id === B)).toMatchObject({ isBlocked: false });
    expect(allRows()).toBe(0);
    expect((await req("GET", `/api/tasks/${a1.id}`)).json()).toMatchObject({ status: "todo" });
  });

  it("doesn't notify when an undo unblocks a phase (undoing the link that blocked it)", async () => {
    await mkTask(A, { startDate: "2030-01-07", dueDate: "2030-01-11" });
    await mkTask(B, { ownerId: editor.id });
    const linked = (await req("POST", `/api/phases/${B}/dependencies`, ctx.admin, { predecessorId: A })).json() as { batchId: string };
    await undo(linked.batchId);
    expect(((await req("GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).phases.find((p) => p.id === B)).toMatchObject({
      isBlocked: false,
    });
    expect(allRows()).toBe(0);
  });

  it("removing the blocking link (a forward action) notifies", async () => {
    await mkTask(A, { startDate: "2030-01-07", dueDate: "2030-01-11" });
    await mkTask(B, { ownerId: editor.id });
    const linked = (await req("POST", `/api/phases/${B}/dependencies`, ctx.admin, { predecessorId: A })).json() as {
      dependency: { id: number };
    };
    await req("DELETE", `/api/phases/${B}/dependencies/${linked.dependency.id}`);
    expect(await types(editor)).toEqual([["phase_unblocked", "phase", B]]);
  });
});

describe("notification endpoints", () => {
  async function seed() {
    // Three notifications for sam and one for tia, written directly.
    const ins = ctx.db.prepare("INSERT INTO notifications (user_id, type, entity_type, entity_id, payload) VALUES (?, ?, 'project', ?, '{}')");
    ins.run(sam.id, "project_started", pid);
    ins.run(tia.id, "project_started", pid);
    ins.run(sam.id, "project_delayed", pid);
    ins.run(sam.id, "project_completed", pid);
  }

  it("lists only the caller's notifications, newest first, with unread filter and pagination", async () => {
    await seed();
    const all = await inbox(sam);
    expect(all.notifications.map((n) => n.type)).toEqual(["project_completed", "project_delayed", "project_started"]);
    expect(all.notifications.every((n) => n.userId === sam.id)).toBe(true);
    expect(all).toMatchObject({ unreadCount: 3, nextBefore: null });
    expect((await inbox(tia)).notifications).toHaveLength(1);

    const page1 = await inbox(sam, "?limit=2");
    expect(page1.notifications.map((n) => n.type)).toEqual(["project_completed", "project_delayed"]);
    expect(page1.nextBefore).toBe(page1.notifications[1]!.id);
    const page2 = await inbox(sam, `?limit=2&before=${page1.nextBefore}`);
    expect(page2.notifications.map((n) => n.type)).toEqual(["project_started"]);
    expect(page2.nextBefore).toBeNull();

    const marked = await req("PATCH", `/api/notifications/${all.notifications[1]!.id}`, sam.cookie, {});
    expect(marked.statusCode).toBe(200);
    expect((marked.json() as NotificationDTO).readAt).toEqual(expect.any(String));
    const unread = await inbox(sam, "?unread=1");
    expect(unread.notifications.map((n) => n.type)).toEqual(["project_completed", "project_started"]);
    expect(unread.unreadCount).toBe(2);

    // Mark unread again, then mark all read.
    await req("PATCH", `/api/notifications/${all.notifications[1]!.id}`, sam.cookie, { read: false });
    expect((await inbox(sam)).unreadCount).toBe(3);
    const readAll = await req("POST", "/api/notifications/read-all", sam.cookie, {});
    expect(readAll.json()).toEqual({ updated: 3 });
    expect((await inbox(sam)).unreadCount).toBe(0);
    // tia's are untouched.
    expect((await inbox(tia)).unreadCount).toBe(1);
  });

  it("someone else's notification is not found; invalid input is rejected; sign-in required", async () => {
    await seed();
    const tias = (await inbox(tia)).notifications[0]!;
    expect((await req("PATCH", `/api/notifications/${tias.id}`, sam.cookie, {})).statusCode).toBe(404);
    expect((await req("PATCH", `/api/notifications/${tias.id}`, ctx.admin, {})).statusCode).toBe(404);
    expect((await inbox(tia)).unreadCount).toBe(1);
    expect((await req("PATCH", `/api/notifications/abc`, sam.cookie, {})).statusCode).toBe(400);
    expect((await req("PATCH", `/api/notifications/${tias.id}`, tia.cookie, { read: "yes" })).statusCode).toBe(400);
    expect((await req("GET", `/api/notifications?limit=0`, sam.cookie)).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: "GET", url: "/api/notifications" })).statusCode).toBe(401);
  });

  it("skips deactivated recipients", async () => {
    await addStakeholder(pid, sam.id);
    await addStakeholder(pid, tia.id);
    expect((await req("PATCH", `/api/users/${tia.id}`, ctx.admin, { isActive: false })).statusCode).toBe(200);
    await req("PATCH", `/api/projects/${pid}`, ctx.admin, { status: "active" });
    expect(ctx.db.prepare("SELECT user_id FROM notifications").pluck().all()).toEqual([sam.id]);
  });
});
