import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, SubscriberDTO, TaskSubscriberListDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";
import type { TaskResultDTO } from "../src/services/taskService.js";

// 2030-01-07 is a Monday.
let ctx: TestContext;
let pid: number;
let general: number;
type U = { cookie: string; id: number };
let editor: U, viewer: U, outsider: U, sam: U, tia: U;

const req = (method: "GET" | "POST" | "DELETE" | "PATCH", url: string, cookie = ctx.admin, payload?: unknown) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
const undo = (batchId: string, cookie = ctx.admin) => req("POST", `/api/audit/batches/${batchId}/undo`, cookie, {});

async function addMember(projectId: number, userId: number, role: "viewer" | "editor" | "admin") {
  const res = await req("POST", `/api/projects/${projectId}/members`, ctx.admin, { userId, role });
  if (res.statusCode !== 200) throw new Error(res.body);
}
async function mkTask(projectId = pid, phaseId = general) {
  const res = await req("POST", `/api/projects/${projectId}/tasks`, ctx.admin, {
    phaseId,
    title: "T",
    startDate: "2030-01-07",
    dueDate: "2030-01-11",
  });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as TaskResultDTO).task;
}
const projectSubscribers = async (projectId = pid) =>
  (await req("GET", `/api/projects/${projectId}/subscribers`)).json() as SubscriberDTO[];
const taskSubscribers = async (taskId: number) =>
  (await req("GET", `/api/tasks/${taskId}/subscribers`)).json() as TaskSubscriberListDTO;
const effective = async (taskId: number) =>
  (await taskSubscribers(taskId)).effective.map((s) => [s.userId, s.role, s.inherited]).sort((a, b) => (a[0] as number) - (b[0] as number));

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  general = ((await req("GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).phases[0]!.id;
  editor = await createUser(ctx, "ed@example.com");
  viewer = await createUser(ctx, "vi@example.com");
  outsider = await createUser(ctx, "out@example.com");
  sam = await createUser(ctx, "sam@example.com");
  tia = await createUser(ctx, "tia@example.com");
  await addMember(pid, editor.id, "editor");
  await addMember(pid, viewer.id, "viewer");
});
afterEach(async () => {
  await ctx.app.close();
});

describe("project subscribers", () => {
  it("adds, changes the role of and removes a subscriber; one role per user", async () => {
    const added = await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: sam.id, role: "reviewer" });
    expect(added.statusCode).toBe(201);
    expect(added.json()).toMatchObject({ subscriber: { userId: sam.id, role: "reviewer", displayName: "sam" }, batchId: expect.any(String) });

    const changed = await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: sam.id, role: "approver" });
    expect(changed.statusCode).toBe(201);
    expect((await projectSubscribers()).map((s) => [s.userId, s.role])).toEqual([[sam.id, "approver"]]);

    const same = await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: sam.id, role: "approver" });
    expect(same.statusCode).toBe(200);
    expect(same.json()).toMatchObject({ batchId: null });

    expect((await req("DELETE", `/api/projects/${pid}/subscribers/${sam.id}`)).statusCode).toBe(200);
    expect(await projectSubscribers()).toEqual([]);
    expect((await req("DELETE", `/api/projects/${pid}/subscribers/${sam.id}`)).statusCode).toBe(404);
  });

  it("validates the user, role and owner", async () => {
    const owner = ((await req("GET", `/api/projects/${pid}`)).json() as { project: { ownerId: number } }).project.ownerId;
    expect((await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: owner, role: "cc" })).statusCode).toBe(400);
    expect((await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: 999, role: "cc" })).statusCode).toBe(400);
    expect((await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: sam.id, role: "boss" })).statusCode).toBe(400);
  });

  it("gives a subscriber read access only; viewers read, project admins manage, outsiders see nothing", async () => {
    await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: sam.id, role: "notify" });
    expect((await req("GET", `/api/projects/${pid}`, sam.cookie)).statusCode).toBe(200);
    expect((await req("GET", `/api/projects/${pid}/subscribers`, viewer.cookie)).statusCode).toBe(200);
    expect((await req("GET", `/api/projects/${pid}/subscribers`, sam.cookie)).statusCode).toBe(200);
    expect((await req("PATCH", `/api/projects/${pid}`, sam.cookie, { name: "x" })).statusCode).toBe(403);

    // Being a subscriber grants read access, so (like membership) it is managed by project admins.
    for (const who of [viewer, editor, sam]) {
      expect((await req("POST", `/api/projects/${pid}/subscribers`, who.cookie, { userId: tia.id, role: "cc" })).statusCode).toBe(403);
      expect((await req("DELETE", `/api/projects/${pid}/subscribers/${sam.id}`, who.cookie)).statusCode).toBe(403);
    }
    expect((await req("GET", `/api/projects/${pid}/subscribers`, outsider.cookie)).statusCode).toBe(404);
    expect((await req("POST", `/api/projects/${pid}/subscribers`, outsider.cookie, { userId: outsider.id, role: "cc" })).statusCode).toBe(404);
    expect((await req("DELETE", `/api/projects/${pid}/subscribers/${sam.id}`, outsider.cookie)).statusCode).toBe(404);
  });

  it("audit rows written before the rename are still undoable", async () => {
    const OLD = ["stake", "holder"].join("");
    const add = (await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: sam.id, role: "reviewer" })).json() as { batchId: string };
    const t = await mkTask();
    const ov = (await req("POST", `/api/tasks/${t.id}/subscribers`, ctx.admin, { userId: sam.id, isExcluded: false, role: "cc" })).json() as { batchId: string };
    ctx.db
      .prepare(
        `UPDATE audit_log SET action = REPLACE(action, 'subscriber', ?), entity_type = REPLACE(entity_type, 'subscriber', ?),
         old_values = REPLACE(old_values, 'subscriber_role', ?), new_values = REPLACE(new_values, 'subscriber_role', ?)
         WHERE entity_type IN ('subscriber', 'task_subscriber')`,
      )
      .run(OLD, OLD, `${OLD}_role`, `${OLD}_role`);
    expect((await undo(ov.batchId)).statusCode).toBe(200);
    expect((await taskSubscribers(t.id)).overrides).toEqual([]);
    expect((await undo(add.batchId)).statusCode).toBe(200);
    expect(await projectSubscribers()).toEqual([]);
  });

  it("undo and redo add, role change and removal; undo re-checks the admin role", async () => {
    const add = (await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: sam.id, role: "reviewer" })).json() as { batchId: string };
    const change = (await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: sam.id, role: "cc" })).json() as { batchId: string };
    const undoneChange = await undo(change.batchId);
    expect(undoneChange.statusCode).toBe(200);
    expect((await projectSubscribers()).map((s) => s.role)).toEqual(["reviewer"]);
    // An undo of a stale state is refused.
    expect((await undo(change.batchId)).statusCode).toBe(409);
    const undoneAdd = await undo(add.batchId);
    expect(undoneAdd.statusCode).toBe(200);
    expect(await projectSubscribers()).toEqual([]);
    // Redo re-adds with the same id.
    expect((await undo((undoneAdd.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect((await projectSubscribers()).map((s) => [s.userId, s.role])).toEqual([[sam.id, "reviewer"]]);

    const removed = (await req("DELETE", `/api/projects/${pid}/subscribers/${sam.id}`)).json() as { batchId: string };
    expect((await undo(removed.batchId)).statusCode).toBe(200);
    expect((await projectSubscribers()).map((s) => s.userId)).toEqual([sam.id]);

    // A project admin who is demoted can no longer undo their subscriber change.
    const lead = await createUser(ctx, "lead@example.com");
    await addMember(pid, lead.id, "admin");
    const theirs = (await req("POST", `/api/projects/${pid}/subscribers`, lead.cookie, { userId: tia.id, role: "cc" })).json() as { batchId: string };
    await addMember(pid, lead.id, "editor");
    expect((await undo(theirs.batchId, lead.cookie)).statusCode).toBe(403);
    expect((await projectSubscribers()).map((s) => s.userId)).toContain(tia.id);
  });
});

describe("task subscribers", () => {
  it("inherits project subscribers; overrides add, change a role, or exclude", async () => {
    await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: sam.id, role: "reviewer" });
    await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: tia.id, role: "notify" });
    const t = await mkTask();
    expect(await effective(t.id)).toEqual([
      [sam.id, "reviewer", true],
      [tia.id, "notify", true],
    ]);

    // Change sam's role on this task, exclude tia, add the editor (a member) as approver.
    expect((await req("POST", `/api/tasks/${t.id}/subscribers`, editor.cookie, { userId: sam.id, isExcluded: false, role: "approver" })).statusCode).toBe(201);
    expect((await req("POST", `/api/tasks/${t.id}/subscribers`, editor.cookie, { userId: tia.id, isExcluded: true })).statusCode).toBe(201);
    expect((await req("POST", `/api/tasks/${t.id}/subscribers`, editor.cookie, { userId: editor.id, isExcluded: false, role: "approver" })).statusCode).toBe(201);
    expect(await effective(t.id)).toEqual([
      [editor.id, "approver", false],
      [sam.id, "approver", false],
    ]);
    const list = await taskSubscribers(t.id);
    expect(list.overrides.map((o) => [o.userId, o.role, o.isExcluded])).toEqual([
      [sam.id, "approver", false],
      [tia.id, null, true],
      [editor.id, "approver", false],
    ]);
    // One override per user per task: setting again changes it in place.
    await req("POST", `/api/tasks/${t.id}/subscribers`, editor.cookie, { userId: tia.id, isExcluded: false, role: "cc" });
    expect((await taskSubscribers(t.id)).overrides).toHaveLength(3);

    // Removing an override falls back to the project's subscribers.
    expect((await req("DELETE", `/api/tasks/${t.id}/subscribers/${tia.id}`, editor.cookie)).statusCode).toBe(200);
    expect((await req("DELETE", `/api/tasks/${t.id}/subscribers/${sam.id}`, editor.cookie)).statusCode).toBe(200);
    expect(await effective(t.id)).toEqual([
      [editor.id, "approver", false],
      [sam.id, "reviewer", true],
      [tia.id, "notify", true],
    ]);
    expect((await req("DELETE", `/api/tasks/${t.id}/subscribers/${sam.id}`, editor.cookie)).statusCode).toBe(404);
    // Another task is unaffected.
    const other = await mkTask();
    expect((await effective(other.id)).map((s) => s[2])).toEqual([true, true]);
  });

  it("validates overrides: only project subscribers can be excluded; added users must be able to see the project", async () => {
    const t = await mkTask();
    expect((await req("POST", `/api/tasks/${t.id}/subscribers`, ctx.admin, { userId: sam.id, isExcluded: true })).statusCode).toBe(400);
    expect((await req("POST", `/api/tasks/${t.id}/subscribers`, ctx.admin, { userId: outsider.id, isExcluded: false, role: "cc" })).statusCode).toBe(400);
    expect((await req("POST", `/api/tasks/${t.id}/subscribers`, ctx.admin, { userId: sam.id, isExcluded: false })).statusCode).toBe(400);
  });

  it("enforces access: viewers read, editors override, other projects' tasks are not found", async () => {
    const t = await mkTask();
    expect((await req("GET", `/api/tasks/${t.id}/subscribers`, viewer.cookie)).statusCode).toBe(200);
    expect((await req("POST", `/api/tasks/${t.id}/subscribers`, viewer.cookie, { userId: viewer.id, isExcluded: false, role: "cc" })).statusCode).toBe(403);
    expect((await req("DELETE", `/api/tasks/${t.id}/subscribers/${viewer.id}`, viewer.cookie)).statusCode).toBe(403);
    for (const [method, url] of [
      ["GET", `/api/tasks/${t.id}/subscribers`],
      ["POST", `/api/tasks/${t.id}/subscribers`],
      ["DELETE", `/api/tasks/${t.id}/subscribers/${viewer.id}`],
    ] as const) {
      const res = await req(method, url, outsider.cookie, method === "POST" ? { userId: outsider.id, isExcluded: false, role: "cc" } : undefined);
      expect(res.statusCode).toBe(404);
    }
    expect((await req("GET", `/api/tasks/99999/subscribers`)).statusCode).toBe(404);
  });

  it("undo and redo task overrides, re-checking the editor role", async () => {
    await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: sam.id, role: "reviewer" });
    const t = await mkTask();
    const excl = (await req("POST", `/api/tasks/${t.id}/subscribers`, editor.cookie, { userId: sam.id, isExcluded: true })).json() as { batchId: string };
    const role = (await req("POST", `/api/tasks/${t.id}/subscribers`, editor.cookie, { userId: sam.id, isExcluded: false, role: "cc" })).json() as { batchId: string };
    expect((await undo(role.batchId, editor.cookie)).statusCode).toBe(200);
    expect(await effective(t.id)).toEqual([]);
    const undone = await undo(excl.batchId, editor.cookie);
    expect(undone.statusCode).toBe(200);
    expect(await effective(t.id)).toEqual([[sam.id, "reviewer", true]]);
    // Demoted to viewer: neither redo nor undo is allowed any more.
    await addMember(pid, editor.id, "viewer");
    expect((await undo((undone.json() as { batchId: string }).batchId, editor.cookie)).statusCode).toBe(403);
    expect(await effective(t.id)).toEqual([[sam.id, "reviewer", true]]);
  });

  it("deleting a task and undoing it restores its overrides; redo removes them again", async () => {
    await req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: sam.id, role: "reviewer" });
    const t = await mkTask();
    await req("POST", `/api/tasks/${t.id}/subscribers`, ctx.admin, { userId: sam.id, isExcluded: true });
    await req("POST", `/api/tasks/${t.id}/subscribers`, ctx.admin, { userId: editor.id, isExcluded: false, role: "approver" });
    const before = await taskSubscribers(t.id);

    const deleted = (await req("DELETE", `/api/tasks/${t.id}`)).json() as { batchId: string };
    expect(ctx.db.prepare("SELECT COUNT(*) FROM task_subscribers").pluck().get()).toBe(0);
    const undone = await undo(deleted.batchId);
    expect(undone.statusCode).toBe(200);
    expect(await taskSubscribers(t.id)).toEqual(before);

    expect((await undo((undone.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect((await req("GET", `/api/tasks/${t.id}`)).statusCode).toBe(404);
    expect(ctx.db.prepare("SELECT COUNT(*) FROM task_subscribers").pluck().get()).toBe(0);
  });

  it("an editor demoted after deleting a task can't undo the delete or its overrides", async () => {
    const t = await mkTask();
    await req("POST", `/api/tasks/${t.id}/subscribers`, ctx.admin, { userId: viewer.id, isExcluded: false, role: "cc" });
    const deleted = (await req("DELETE", `/api/tasks/${t.id}`, editor.cookie)).json() as { batchId: string };
    await addMember(pid, editor.id, "viewer");
    expect((await undo(deleted.batchId, editor.cookie)).statusCode).toBe(403);
    expect(ctx.db.prepare("SELECT COUNT(*) FROM task_subscribers").pluck().get()).toBe(0);
  });

  it("refuses to undo a task's creation once it has overrides (they would vanish untracked)", async () => {
    const created = (await req("POST", `/api/projects/${pid}/tasks`, ctx.admin, {
      phaseId: general,
      title: "T",
      startDate: "2030-01-07",
      dueDate: "2030-01-11",
    })).json() as TaskResultDTO;
    await req("POST", `/api/tasks/${created.task.id}/subscribers`, ctx.admin, { userId: viewer.id, isExcluded: false, role: "cc" });
    expect((await undo(created.batchId)).statusCode).toBe(409);
  });
});
