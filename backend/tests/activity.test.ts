import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { activityText, type ActivityChange, type ActivityEntryDTO, type ActivityPageDTO, type PhaseListDTO, type TagDTO, type TaskDTO } from "@powerscape/shared";
import { addUnscheduledPhase, as, createPhase, createProject, createOutsider, createUser, setup, type TestContext } from "./helpers.js";

// 2030-01-07 is a Monday.
type U = { cookie: string; id: number };
let ctx: TestContext;
let pid: number;
let general: number;
let editor: U, viewer: U, outsider: U, sam: U;

const req = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown, cookie = ctx.admin) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });

async function ok<T>(res: Promise<{ statusCode: number; body: string; json: () => unknown }>): Promise<T> {
  const r = await res;
  if (r.statusCode >= 300) throw new Error(`${r.statusCode}: ${r.body}`);
  return (r.body ? r.json() : undefined) as T;
}

async function addMember(projectId: number, userId: number, role: "viewer" | "editor" | "admin") {
  await ok(req("POST", `/api/projects/${projectId}/members`, { userId, role }));
}

async function mkTask(extra: Record<string, unknown> = {}, projectId = pid, phaseId = general): Promise<TaskDTO> {
  return (await ok<{ task: TaskDTO }>(req("POST", `/api/projects/${projectId}/tasks`, { phaseId, title: "Build it", ...extra }))).task;
}
const patch = (id: number, body: object, cookie = ctx.admin) => ok<{ batchId: string }>(req("PATCH", `/api/tasks/${id}`, body, cookie));
const undo = (batchId: string) => ok<{ batchId: string }>(req("POST", `/api/audit/batches/${batchId}/undo`, {}));

const taskLog = async (id: number, query = "", cookie = ctx.admin) =>
  ok<ActivityPageDTO>(req("GET", `/api/tasks/${id}/activity${query}`, undefined, cookie));
const projectLog = async (id: number, query = "", cookie = ctx.admin) =>
  ok<ActivityPageDTO>(req("GET", `/api/projects/${id}/activity${query}`, undefined, cookie));

/** The newest entry's changes. */
const latest = async (id: number) => (await taskLog(id)).entries[0]!;
const types = (e: ActivityEntryDTO) => e.changes.map((c) => c.type);
const find = <T extends ActivityChange["type"]>(e: ActivityEntryDTO, type: T) =>
  e.changes.find((c) => c.type === type) as Extract<ActivityChange, { type: T }> | undefined;

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  general = (await ok<PhaseListDTO>(req("GET", `/api/projects/${pid}/phases`))).phases[0]!.id;
  editor = await createUser(ctx, "ed@example.com");
  viewer = await createUser(ctx, "vi@example.com");
  outsider = await createOutsider(ctx, "out@example.com");
  sam = await createUser(ctx, "sam@example.com");
  await addMember(pid, editor.id, "editor");
  await addMember(pid, viewer.id, "viewer");
});
afterEach(async () => {
  await ctx.app.close();
});

describe("task activity", () => {
  it("logs creation with its place, then each change as structured changes", async () => {
    const task = await mkTask();
    let log = await taskLog(task.id);
    expect(log.total).toBe(1);
    expect(log.entries[0]).toMatchObject({
      subject: { type: "task", id: task.id, name: "Build it" },
      actor: { name: "Ada Admin" },
      cause: null,
      undone: null,
      changes: [{ type: "task_created", place: { kind: "project", project: { id: pid, name: "Alpha" }, phase: { id: general, name: "General" } }, parent: null }],
    });

    await patch(task.id, { status: "in_progress" });
    expect((await latest(task.id)).changes).toEqual([{ type: "status", from: "todo", to: "in_progress" }]);

    await patch(task.id, { ownerId: editor.id });
    expect((await latest(task.id)).changes).toEqual([
      { type: "owner", from: { id: expect.any(Number), name: "Ada Admin" }, to: { id: editor.id, name: "ed" } },
    ]);

    await patch(task.id, { reminderAt: "2030-01-10T09:00" });
    expect((await latest(task.id)).changes).toEqual([{ type: "reminder", from: null, to: "2030-01-10T09:00" }]);

    await patch(task.id, { isPinned: true });
    expect((await latest(task.id)).changes).toEqual([{ type: "pinned", pinned: true }]);

    await patch(task.id, { title: "Build it well", description: "With care" });
    expect((await latest(task.id)).changes).toEqual([{ type: "title_edited" }, { type: "description_edited" }]);

    const review = await createPhase(ctx, ctx.admin, pid, "Review", "2030-02-01", "2030-02-08");
    await patch(task.id, { phaseId: review });
    expect((await latest(task.id)).changes).toEqual([
      {
        type: "moved",
        from: { kind: "project", project: { id: pid, name: "Alpha" }, phase: { id: general, name: "General" } },
        to: { kind: "project", project: { id: pid, name: "Alpha" }, phase: { id: review, name: "Review" } },
      },
    ]);

    const bug = await ok<TagDTO>(req("POST", "/api/tags", { name: "bug", color: "#ef4444" }));
    await ok(req("PUT", `/api/tasks/${task.id}/tags`, { tagIds: [bug.id] }));
    expect((await latest(task.id)).changes).toEqual([{ type: "tags", added: [{ id: bug.id, name: "bug", color: "#ef4444" }], removed: [] }]);
    // A tag deleted since still reads by the name it had.
    await ok(req("PUT", `/api/tasks/${task.id}/tags`, { tagIds: [] }));
    await ok(req("DELETE", `/api/tags/${bug.id}`));
    expect((await latest(task.id)).changes).toEqual([{ type: "tags", added: [], removed: [{ id: bug.id, name: "bug", color: "#ef4444" }] }]);

    await ok(req("POST", `/api/tasks/${task.id}/subscribers`, { userId: viewer.id, isExcluded: false, role: "reviewer" }));
    expect((await latest(task.id)).changes).toEqual([
      { type: "task_subscriber", action: "added", user: { id: viewer.id, name: "vi" }, role: "reviewer", excluded: false },
    ]);

    await ok(req("POST", `/api/tasks/${task.id}/archive`, {}));
    expect(types(await latest(task.id))).toEqual(["archived"]);
    // Archived tasks keep their log.
    await ok(req("POST", `/api/tasks/${task.id}/restore`, {}));
    expect(types(await latest(task.id))).toEqual(["restored"]);

    log = await taskLog(task.id);
    expect(log.total).toBe(12);
    expect(log.entries.every((e) => e.cause === null && e.undone === null)).toBe(true);
  });

  it("logs reorders by drag, but not the renumbering of the siblings they push", async () => {
    const a = await mkTask({ title: "A" });
    const b = await mkTask({ title: "B" });
    await patch(b.id, { orderIndex: 0 });
    expect(types(await latest(b.id))).toEqual(["reordered"]);
    // A moved down as a side effect: not an entry of its own.
    expect(types(await latest(a.id))).toEqual(["task_created"]);
  });

  it("logs links, attachments and nesting/promotion with the other task named", async () => {
    const a = await mkTask({ title: "A" });
    const b = await mkTask({ title: "B" });
    await ok(req("POST", `/api/tasks/${a.id}/link-subtasks`, { targetId: b.id }));
    expect((await latest(a.id)).changes).toEqual([{ type: "linked", with: { id: b.id, name: "B" } }]);
    expect((await latest(b.id)).changes).toEqual([{ type: "linked", with: { id: a.id, name: "A" } }]);
    await ok(req("POST", `/api/tasks/${a.id}/unlink-subtasks`, {}));
    expect((await latest(a.id)).changes).toEqual([{ type: "unlinked", with: { id: b.id, name: "B" } }]);

    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const up = await as(ctx, ctx.admin, {
      method: "POST",
      url: `/api/tasks/${a.id}/images?name=shot.png`,
      payload: png,
      headers: { "content-type": "application/octet-stream" },
    });
    expect(up.statusCode).toBe(201);
    expect((await latest(a.id)).changes).toEqual([{ type: "attachment", action: "added", fileName: "shot.png" }]);

    await ok(req("POST", `/api/tasks/${b.id}/nest`, { parentId: a.id }));
    expect(types(await latest(b.id))).toContain("nested");
    expect(find(await latest(b.id), "nested")).toEqual({ type: "nested", into: { id: a.id, name: "A" } });
    expect((await latest(a.id)).changes).toEqual([{ type: "subtask", action: "nested", subtask: { id: b.id, name: "B" } }]);

    await ok(req("POST", `/api/tasks/${b.id}/promote`, {}));
    expect((await latest(b.id)).changes).toEqual([{ type: "promoted", from: { id: a.id, name: "A" } }]);
    expect((await latest(a.id)).changes).toEqual([{ type: "subtask", action: "promoted", subtask: { id: b.id, name: "B" } }]);
  });

  it("shows a sub-task's changes in its own log and as one summary line in its parent's", async () => {
    const parent = await mkTask({ title: "Parent" });
    const sub = await mkTask({ title: "Write tests", parentId: parent.id });
    expect((await latest(parent.id)).changes).toEqual([{ type: "subtask", action: "added", subtask: { id: sub.id, name: "Write tests" } }]);
    expect((await latest(sub.id)).changes).toEqual([
      { type: "task_created", place: expect.objectContaining({ kind: "project" }), parent: { id: parent.id, name: "Parent" } },
    ]);

    await patch(sub.id, { status: "done" });
    expect((await latest(sub.id)).changes).toEqual([{ type: "status", from: "todo", to: "done" }]);
    expect((await latest(parent.id)).changes).toEqual([{ type: "subtask", action: "completed", subtask: { id: sub.id, name: "Write tests" } }]);

    // A sub-task title edit has no summary line: it stays in the sub-task's own log.
    await patch(sub.id, { title: "Write more tests" });
    expect(types(await latest(sub.id))).toEqual(["title_edited"]);
    expect(find(await latest(parent.id), "subtask")?.action).toBe("completed");

    const second = await mkTask({ title: "Second", parentId: parent.id });
    await patch(second.id, { orderIndex: 0 });
    expect((await latest(parent.id)).changes).toEqual([{ type: "subtask", action: "reordered", subtask: { id: second.id, name: "Second" } }]);

    await ok(req("DELETE", `/api/tasks/${second.id}`));
    expect((await latest(parent.id)).changes).toEqual([{ type: "subtask", action: "removed", subtask: { id: second.id, name: "Second" } }]);
  });

  it("names the cause of a change the system made: a reopened sub-task reopening its parent", async () => {
    const parent = await mkTask({ title: "Parent" });
    const sub = await mkTask({ title: "Sub", parentId: parent.id });
    await patch(sub.id, { status: "done" });
    await patch(parent.id, { status: "done" });
    await patch(sub.id, { status: "todo" });
    const entry = await latest(parent.id);
    expect(entry.changes).toEqual([
      { type: "subtask", action: "reopened", subtask: { id: sub.id, name: "Sub" } },
      { type: "status", from: "done", to: "review" },
    ]);
    expect(entry.cause).toEqual({ kind: "reopen", subject: { type: "task", id: sub.id, name: "Sub" } });
    // The sub-task's own entry is the user's action: no cause.
    expect((await latest(sub.id)).cause).toBeNull();
  });

  it("names a phase shift that moved a task's reminder", async () => {
    const task = await mkTask({ reminderAt: "2030-01-09T09:00" });
    await ok(req("POST", `/api/phases/${general}/move`, { startDate: "2030-01-14", endDate: "2030-04-05" }));
    const entry = await latest(task.id);
    expect(entry.changes).toEqual([{ type: "reminder", from: "2030-01-09T09:00", to: "2030-01-16T09:00" }]);
    expect(entry.cause).toEqual({ kind: "shift", subject: { type: "phase", id: general, name: "General" } });
  });

  it("reads one action as one entry, even when it changes several fields", async () => {
    const task = await mkTask();
    await patch(task.id, { status: "review", ownerId: editor.id, title: "New" });
    const log = await taskLog(task.id);
    expect(log.total).toBe(2);
    expect(types(log.entries[0]!)).toEqual(["status", "owner", "title_edited"]);
  });

  it("marks an undone action in place, hides the undo, and clears the mark on redo", async () => {
    const task = await mkTask();
    const { batchId } = await patch(task.id, { status: "in_progress" });
    await patch(task.id, { title: "Later" });
    const undone = await undo(batchId).catch(() => null);
    // The title edit came after, so the status change can't be undone on its own; undo the last one.
    expect(undone).toBeNull();

    const other = await mkTask({ title: "Other" });
    const first = await patch(other.id, { status: "in_progress" });
    const u = await undo(first.batchId);
    let log = await taskLog(other.id);
    expect(log.total).toBe(2);
    expect(log.entries[0]).toMatchObject({
      batchId: first.batchId,
      changes: [{ type: "status", from: "todo", to: "in_progress" }],
      undone: { by: { name: "Ada Admin" }, at: expect.any(String) },
    });

    // Redo (undoing the undo): the action is live again, and the redo is no entry either.
    const redo = await undo(u.batchId);
    log = await taskLog(other.id);
    expect(log.total).toBe(2);
    expect(log.entries[0]).toMatchObject({ batchId: first.batchId, undone: null });

    // Undoing the redo marks the original undone again.
    await undo(redo.batchId);
    log = await taskLog(other.id);
    expect(log.total).toBe(2);
    expect(log.entries[0]!.undone).not.toBeNull();
  });

  it("pages 30 entries at a time, newest first", async () => {
    const task = await mkTask();
    for (let i = 0; i < 31; i++) await patch(task.id, { title: `Title ${i}` });
    const page1 = await taskLog(task.id);
    expect(page1.total).toBe(32);
    expect(page1.entries).toHaveLength(30);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await taskLog(task.id, `?before=${page1.nextCursor}`);
    expect(page2.total).toBe(32);
    expect(page2.entries.map((e) => types(e))).toEqual([["title_edited"], ["task_created"]]);
    expect(page2.nextCursor).toBeNull();
    const all = [...page1.entries, ...page2.entries].map((e) => e.id);
    expect(new Set(all).size).toBe(32);
    expect((await req("GET", `/api/tasks/${task.id}/activity?before=abc`)).statusCode).toBe(400);
  });

  it("is readable by anyone who can see the task, and nobody else", async () => {
    const task = await mkTask();
    expect((await req("GET", `/api/tasks/${task.id}/activity`, undefined, outsider.cookie)).statusCode).toBe(404);
    expect((await taskLog(task.id, "", viewer.cookie)).total).toBe(1);
    await ok(req("POST", `/api/projects/${pid}/subscribers`, { userId: sam.id, role: "notify" }));
    expect((await taskLog(task.id, "", sam.cookie)).total).toBe(1);
    expect((await req("GET", "/api/tasks/999999/activity")).statusCode).toBe(404);
  });

  it("lets the owner of a Personal Board task read its log, and logs the move to the board", async () => {
    const task = await mkTask({ title: "Mine" }, pid, general);
    await ok(req("POST", `/api/tasks/${task.id}/move-to-board`, {}, ctx.admin));
    const entry = await latest(task.id);
    expect(find(entry, "moved")?.to).toMatchObject({ kind: "personal", owner: { name: "Ada Admin" } });
    // The project's members no longer see it.
    expect((await req("GET", `/api/tasks/${task.id}/activity`, undefined, viewer.cookie)).statusCode).toBe(404);
  });
});

describe("project activity", () => {
  it("logs project details, members, subscribers and dependencies", async () => {
    await ok(req("PATCH", `/api/projects/${pid}`, { name: "Beta", description: "x", isPinned: true }));
    const entry = (await projectLog(pid)).entries[0]!;
    expect(entry.subject).toEqual({ type: "project", id: pid, name: "Beta" });
    expect(entry.changes).toEqual([
      { type: "project_renamed", from: "Alpha", to: "Beta" },
      { type: "project_described" },
      { type: "project_pinned", pinned: true },
    ]);
    await ok(req("PATCH", `/api/projects/${pid}`, { status: "active" }));
    expect((await projectLog(pid)).entries[0]!.changes).toEqual([{ type: "project_status", from: "planning", to: "active" }]);

    await addMember(pid, sam.id, "viewer");
    expect((await projectLog(pid)).entries[0]!.changes).toEqual([
      { type: "member", action: "added", user: { id: sam.id, name: "sam" }, role: "viewer", fromRole: null },
    ]);
    await addMember(pid, sam.id, "editor");
    expect((await projectLog(pid)).entries[0]!.changes).toEqual([
      { type: "member", action: "role_changed", user: { id: sam.id, name: "sam" }, role: "editor", fromRole: "viewer" },
    ]);
    await ok(req("DELETE", `/api/projects/${pid}/members/${sam.id}`));
    expect(find((await projectLog(pid)).entries[0]!, "member")).toMatchObject({ action: "removed", user: { id: sam.id } });

    await ok(req("POST", `/api/projects/${pid}/subscribers`, { userId: sam.id, role: "notify" }));
    expect((await projectLog(pid)).entries[0]!.changes).toEqual([
      { type: "subscriber", action: "added", user: { id: sam.id, name: "sam" }, role: "notify" },
    ]);

    await ok(req("PATCH", `/api/projects/${pid}`, { isPinned: false }));
    const other = await createProject(ctx, ctx.admin, "Gamma", "2030-01-07", "2030-02-01");
    await ok(req("POST", `/api/projects/${pid}/dependencies`, { predecessorId: other }));
    expect(find((await projectLog(pid)).entries[0]!, "project_dependency")).toEqual({
      type: "project_dependency",
      action: "added",
      other: { id: other, name: "Gamma" },
      direction: "after",
    });
    expect(find((await projectLog(other)).entries[0]!, "project_dependency")).toEqual({
      type: "project_dependency",
      action: "added",
      other: { id: pid, name: "Beta" },
      direction: "before",
    });
  });

  it("logs project moves with the number of projects moved, and names the cause in the others", async () => {
    const next = await createProject(ctx, ctx.admin, "Next", "2030-04-01", "2030-05-01");
    await ok(req("POST", `/api/projects/${next}/dependencies`, { predecessorId: pid }));
    await ok(req("POST", `/api/projects/${pid}/move`, { startDate: "2030-02-04", predictedEndDate: "2030-04-26" }));
    const mine = (await projectLog(pid)).entries[0]!;
    expect(mine.changes[0]).toMatchObject({ type: "project_shifted", from: { start: "2030-01-07" }, to: { start: "2030-02-04" }, projectsMoved: 2 });
    expect(mine.cause).toBeNull();
    const theirs = (await projectLog(next)).entries[0]!;
    expect(theirs.changes[0]).toMatchObject({ type: "project_shifted", projectsMoved: 2 });
    expect(theirs.cause).toEqual({ kind: "move", subject: { type: "project", id: pid, name: "Alpha" } });
  });

  it("logs phase events, folded into the project's entry for their action", async () => {
    const build = await addUnscheduledPhase(ctx, ctx.admin, pid, "Build");
    expect(find((await projectLog(pid)).entries[0]!, "phase_added")).toEqual({ type: "phase_added", phase: { id: build, name: "Build" } });
    // Scheduling it gives it its first dates.
    await ok(req("POST", `/api/phases/${build}/move`, { startDate: "2030-02-04", endDate: "2030-02-15" }));
    expect(find((await projectLog(pid)).entries[0]!, "phase_dated")).toMatchObject({ from: { start: null, end: null }, to: { start: "2030-02-04", end: "2030-02-15" } });
    await ok(req("PATCH", `/api/phases/${build}`, { name: "Make", description: "d" }));
    expect((await projectLog(pid)).entries[0]!.changes).toEqual([
      { type: "phase_renamed", phase: { id: build, name: "Make" }, from: "Build", to: "Make" },
      { type: "phase_described", phase: { id: build, name: "Make" } },
    ]);
    await ok(req("POST", `/api/phases/${build}/move`, { startDate: "2030-02-11", endDate: "2030-02-22" }));
    expect((await projectLog(pid)).entries[0]!.changes).toEqual([
      { type: "phase_moved", phase: { id: build, name: "Make" }, from: { start: "2030-02-04", end: "2030-02-15" }, to: { start: "2030-02-11", end: "2030-02-22" } },
    ]);
    await ok(req("POST", `/api/phases/${build}/move`, { endDate: "2030-03-01" }));
    expect(types((await projectLog(pid)).entries[0]!)).toEqual(["phase_dated"]);

    // A link to an unfinished phase blocks Make; finishing General's work unblocks it.
    const task = await mkTask();
    await ok(req("POST", `/api/phases/${build}/dependencies`, { predecessorId: general }));
    expect(find((await projectLog(pid)).entries[0]!, "phase_dependency")).toEqual({
      type: "phase_dependency",
      action: "added",
      phase: { id: build, name: "Make" },
      other: { id: general, name: "General" },
    });
    await patch(task.id, { status: "done" });
    const unblocked = (await projectLog(pid)).entries[0]!;
    expect(unblocked.changes).toEqual([{ type: "phase_unblocked", phase: { id: build, name: "Make" } }]);
    expect(unblocked.cause).toEqual({ kind: "change", subject: { type: "task", id: task.id, name: "Build it" } });

    await ok(req("POST", `/api/projects/${pid}/phases/reorder`, { phaseIds: [build, general] }));
    expect(types((await projectLog(pid)).entries[0]!)).toEqual(["phase_reordered"]);

    await ok(req("DELETE", `/api/phases/${build}`));
    const removed = (await projectLog(pid)).entries[0]!;
    expect(removed.changes).toContainEqual({ type: "phase_removed", phase: { id: build, name: "Make" } });
    expect(removed.changes).toContainEqual({ type: "phase_dependency", action: "removed", phase: { id: build, name: "Make" }, other: { id: general, name: "General" } });
    expect(removed.cause).toBeNull();
  });

  it("leaves task events out unless asked, then names each task", async () => {
    const before = (await projectLog(pid)).total;
    const task = await mkTask({ title: "Feature" });
    await patch(task.id, { status: "in_progress" });
    expect((await projectLog(pid)).total).toBe(before);
    const withTasks = await projectLog(pid, "?includeTasks=1");
    expect(withTasks.total).toBe(before + 2);
    expect(withTasks.entries[0]).toMatchObject({
      subject: { type: "task", id: task.id, name: "Feature" },
      changes: [{ type: "status", from: "todo", to: "in_progress" }],
    });
  });

  it("is readable by viewers and subscribers, not by outsiders; archived projects keep their log", async () => {
    expect((await req("GET", `/api/projects/${pid}/activity`, undefined, outsider.cookie)).statusCode).toBe(404);
    expect((await projectLog(pid, "", viewer.cookie)).total).toBeGreaterThan(0);
    await ok(req("POST", `/api/projects/${pid}/subscribers`, { userId: sam.id, role: "cc" }));
    expect((await projectLog(pid, "", sam.cookie)).total).toBeGreaterThan(0);
    await ok(req("DELETE", `/api/projects/${pid}`));
    const log = await projectLog(pid, "", viewer.cookie);
    expect(log.entries[0]!.changes).toEqual([{ type: "project_status", from: "planning", to: "archived" }]);
  });

  it("shows a deleted actor as Former member", async () => {
    // Users are never hard-deleted by the app; a row whose user is gone still reads.
    await ctx.db`ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS audit_log_user_id_fkey`;
    await ok(req("PATCH", `/api/projects/${pid}`, { name: "Renamed" }, editor.cookie));
    await ctx.db`DELETE FROM project_members WHERE user_id = ${editor.id}`;
    await ctx.db`DELETE FROM sessions WHERE user_id = ${editor.id}`;
    await ctx.db`DELETE FROM users WHERE id = ${editor.id}`;
    expect((await projectLog(pid)).entries[0]!.actor).toEqual({ id: null, name: "Former member", avatarUrl: null, accentColor: null });
  });
});

describe("sentences", () => {
  it("reads entries from the API back as the shared sentences", async () => {
    const parent = await mkTask({ title: "Parent", reminderAt: "2030-01-09T09:00" });
    const sub = await mkTask({ title: "Write tests", parentId: parent.id });
    await patch(parent.id, { status: "review" });
    expect(activityText(await latest(parent.id), { perspective: "task" })).toBe("Ada Admin moved it to Review");
    await patch(sub.id, { status: "done" });
    expect(activityText(await latest(parent.id), { perspective: "task" })).toBe("Ada Admin completed sub-task Write tests");
    await ok(req("POST", `/api/phases/${general}/move`, { startDate: "2030-01-14", endDate: "2030-04-05" }));
    expect(activityText(await latest(parent.id), { perspective: "task" })).toMatch(/^Ada Admin's shift of General .*9 Jan.*16 Jan/);
    const withTasks = await projectLog(pid, "?includeTasks=1");
    const statusEntry = withTasks.entries.find((e) => e.subject.type === "task" && find(e, "status")?.to === "review")!;
    expect(activityText(statusEntry, { perspective: "project" })).toBe("Ada Admin moved Parent to Review");
  });
});
