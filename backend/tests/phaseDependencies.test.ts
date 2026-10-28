import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Records calls to the unblock hook (notifications are Task 5's; the hook itself is a no-op).
const unblockCalls = vi.hoisted(() => [] as [number, readonly number[], string][]);
vi.mock("../src/services/phaseEvents.js", () => ({
  phasesUnblocked: (_db: unknown, projectId: number, phaseIds: readonly number[], batchId: string) => {
    unblockCalls.push([projectId, [...phaseIds], batchId]);
  },
}));
import { defaultCalendar, type PhaseDTO, type PhaseListDTO, type TaskDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";
import type { PhaseDependencyResult, PhaseMoveResult } from "../src/services/phaseDependencyService.js";
import type { TaskResultDTO } from "../src/services/taskService.js";

// 2030-01-07 is a Monday. The project runs 2030-01-07 .. 2030-03-29.
let ctx: TestContext;
let pid: number;
let A: number;

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  A = (await list(pid)).phases[0]!.id;
});
afterEach(async () => {
  await ctx.app.close();
});

const post = (url: string, payload: unknown, cookie = ctx.admin) => as(ctx, cookie, { method: "POST", url, payload: payload as object });
const del = (url: string, cookie = ctx.admin) => as(ctx, cookie, { method: "DELETE", url });
const patch = (id: number, payload: Record<string, unknown>, cookie = ctx.admin) =>
  as(ctx, cookie, { method: "PATCH", url: `/api/tasks/${id}`, payload });
const undo = (batchId: string, cookie = ctx.admin) => post(`/api/audit/batches/${batchId}/undo`, {}, cookie);

async function list(projectId = pid, cookie = ctx.admin): Promise<PhaseListDTO> {
  return (await as(ctx, cookie, { method: "GET", url: `/api/projects/${projectId}/phases` })).json() as PhaseListDTO;
}
async function phase(id: number, projectId = pid): Promise<PhaseDTO> {
  return (await list(projectId)).phases.find((p) => p.id === id)!;
}
async function task(id: number): Promise<TaskDTO> {
  return (await as(ctx, ctx.admin, { method: "GET", url: `/api/tasks/${id}` })).json() as TaskDTO;
}
async function mkPhase(name: string, startDate: string, projectId = pid): Promise<number> {
  const res = await post(`/api/projects/${projectId}/phases`, { name, startDate });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as PhaseDTO).id;
}
async function mkTask(phaseId: number, startDate: string, dueDate: string, extra: Record<string, unknown> = {}, projectId = pid) {
  const res = await post(`/api/projects/${projectId}/tasks`, { phaseId, title: "T", startDate, dueDate, ...extra });
  if (res.statusCode !== 201) throw new Error(res.body);
  return res.json() as TaskResultDTO;
}
async function link(successor: number, predecessor: number): Promise<PhaseDependencyResult> {
  const res = await post(`/api/phases/${successor}/dependencies`, { predecessorId: predecessor });
  if (res.statusCode !== 201) throw new Error(res.body);
  return res.json() as PhaseDependencyResult;
}
const pairs = (l: PhaseListDTO) => l.dependencies.map((d) => [d.sourcePhaseId, d.targetPhaseId]);
const dates = async () => {
  const l = await list();
  return {
    phases: l.phases.map((p) => [p.id, p.startDate, p.endDate]),
    tasks: l.tasks.map((t) => [t.id, t.startDate, t.dueDate, t.slaStartedAt]),
  };
};

describe("adding and removing phase dependencies", () => {
  it("links phases of one project and rejects cycles, self-links and duplicates", async () => {
    const B = await mkPhase("B", "2030-01-21");
    const C = await mkPhase("C", "2030-02-04");
    const added = await link(B, A);
    expect(added.dependency).toMatchObject({ sourcePhaseId: A, targetPhaseId: B });
    expect(added.batchId).toEqual(expect.any(String));
    await link(C, B);
    expect(pairs(await list())).toEqual([
      [A, B],
      [B, C],
    ]);

    expect((await post(`/api/phases/${B}/dependencies`, { predecessorId: A })).statusCode).toBe(409);
    expect((await post(`/api/phases/${B}/dependencies`, { predecessorId: B })).statusCode).toBe(400);
    const cycle = await post(`/api/phases/${A}/dependencies`, { predecessorId: C });
    expect(cycle.statusCode).toBe(400);
    expect(cycle.json().error).toMatch(/circular/);
    expect((await post(`/api/phases/${B}/dependencies`, { predecessorId: A, lagDays: 2 })).statusCode).toBe(400);
  });

  it("treats other projects' phases and dependencies as not found", async () => {
    const other = await createProject(ctx, ctx.admin, "Other", "2030-01-07", "2030-03-29");
    const X = (await list(other)).phases[0]!.id;
    const Y = await mkPhase("Y", "2030-01-21", other);
    const B = await mkPhase("B", "2030-01-21");
    expect((await post(`/api/phases/${B}/dependencies`, { predecessorId: X })).statusCode).toBe(404);
    expect((await post(`/api/phases/${X}/dependencies`, { predecessorId: A })).statusCode).toBe(404);
    expect((await post(`/api/phases/999/dependencies`, { predecessorId: A })).statusCode).toBe(404);

    const foreign = await link(Y, X);
    expect((await del(`/api/phases/${B}/dependencies/${foreign.dependency.id}`)).statusCode).toBe(404);
    const mine = await link(B, A);
    // The dependency exists but isn't attached to that phase.
    const C = await mkPhase("C", "2030-02-04");
    expect((await del(`/api/phases/${C}/dependencies/${mine.dependency.id}`)).statusCode).toBe(404);
    expect(pairs(await list())).toEqual([[A, B]]);
  });

  it("enforces roles: viewers read, editors change, outsiders see nothing", async () => {
    const viewer = await createUser(ctx, "v@example.com");
    const outsider = await createUser(ctx, "o@example.com");
    await post(`/api/projects/${pid}/members`, { userId: viewer.id, role: "viewer" });
    const B = await mkPhase("B", "2030-01-21");
    const t = await mkTask(A, "2030-01-07", "2030-01-11");
    const dep = await link(B, A);

    expect(pairs(await list(pid, viewer.cookie))).toEqual([[A, B]]);
    for (const [cookie, code] of [
      [viewer.cookie, 403],
      [outsider.cookie, 404],
    ] as const) {
      expect((await post(`/api/phases/${B}/dependencies`, { predecessorId: A }, cookie)).statusCode).toBe(code);
      expect((await del(`/api/phases/${B}/dependencies/${dep.dependency.id}`, cookie)).statusCode).toBe(code);
      expect((await post(`/api/phases/${B}/move/preview`, { startDate: "2030-01-28" }, cookie)).statusCode).toBe(code);
      expect((await post(`/api/phases/${B}/move`, { startDate: "2030-01-28" }, cookie)).statusCode).toBe(code);
      expect((await post(`/api/tasks/${t.task.id}/dates/preview`, { dueDate: "2030-01-14" }, cookie)).statusCode).toBe(code);
    }
    expect((await phase(B)).startDate).toBe("2030-01-21");
  });

  it("removing the last blocking link unblocks the successor; undo blocks it again", async () => {
    const B = await mkPhase("B", "2030-01-14");
    await mkTask(A, "2030-01-07", "2030-01-11");
    const dep = await link(B, A);
    expect(await phase(B)).toMatchObject({ isBlocked: true, unblockedAt: null });

    const removed = await del(`/api/phases/${B}/dependencies/${dep.dependency.id}`);
    expect(removed.statusCode).toBe(200);
    const body = removed.json() as { phases: PhaseDTO[]; batchId: string };
    expect(body.phases.find((p) => p.id === B)).toMatchObject({ isBlocked: false, unblockedAt: expect.any(String) });

    expect((await undo(body.batchId)).statusCode).toBe(200);
    expect(pairs(await list())).toEqual([[A, B]]);
    expect(await phase(B)).toMatchObject({ isBlocked: true, unblockedAt: null });
  });
});

describe("blocked phases and the To-do gate", () => {
  it("waits on every incomplete predecessor and holds tasks in To do until all are done", async () => {
    const B = await mkPhase("B", "2030-01-07");
    const C = await mkPhase("C", "2030-01-14");
    const a1 = (await mkTask(A, "2030-01-07", "2030-01-11")).task;
    const b1 = (await mkTask(B, "2030-01-07", "2030-01-11")).task;
    const c1 = (await mkTask(C, "2030-01-14", "2030-01-18")).task;
    await link(C, A);
    await link(C, B);
    expect(await phase(C)).toMatchObject({ isBlocked: true, waitingOn: ["General", "B"] });

    const gated = await patch(c1.id, { status: "in_progress" });
    expect(gated.statusCode).toBe(409);
    expect(gated.json().error).toMatch(/waiting on General, B/);
    expect((await post(`/api/projects/${pid}/tasks`, { phaseId: C, title: "x", startDate: "2030-01-14", dueDate: "2030-01-14", status: "done" })).statusCode).toBe(409);
    // Blocked tasks can still be edited and reclassified.
    expect((await patch(c1.id, { title: "Renamed", quadrant: "do" })).statusCode).toBe(200);

    await patch(a1.id, { status: "done" });
    expect(await phase(C)).toMatchObject({ isBlocked: true, waitingOn: ["B"], unblockedAt: null });
    expect((await patch(c1.id, { status: "in_progress" })).statusCode).toBe(409);

    const last = (await (await patch(b1.id, { status: "done" })).json()) as TaskResultDTO;
    expect(last.phases.find((p) => p.id === C)).toMatchObject({ isBlocked: false, waitingOn: [], unblockedAt: expect.any(String) });
    expect((await patch(c1.id, { status: "in_progress" })).statusCode).toBe(200);
  });

  it("refuses to move started work into a blocked phase, but To-do tasks may move", async () => {
    const B = await mkPhase("B", "2030-01-14");
    await mkTask(A, "2030-01-07", "2030-01-11");
    const started = (await mkTask(A, "2030-01-07", "2030-01-11", { status: "in_progress" })).task;
    const todo = (await mkTask(A, "2030-01-07", "2030-01-11")).task;
    await link(B, A);
    expect((await patch(started.id, { phaseId: B, startDate: "2030-01-14", dueDate: "2030-01-14" })).statusCode).toBe(409);
    expect((await patch(todo.id, { phaseId: B, startDate: "2030-01-14", dueDate: "2030-01-14" })).statusCode).toBe(200);
  });

  it("deleting the last open task of a predecessor unblocks its successors", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const a1 = (await mkTask(A, "2030-01-07", "2030-01-11")).task;
    await link(B, A);
    const res = (await del(`/api/tasks/${a1.id}`)).json() as { phases: PhaseDTO[] };
    expect(res.phases.find((p) => p.id === B)).toMatchObject({ isBlocked: false });
  });
});

describe("SLA clocks and blocking", () => {
  // A project that has already started, so running clocks start at classification time.
  let past: number;
  let P: number;
  let Q: number;
  beforeEach(async () => {
    past = await createProject(ctx, ctx.admin, "Past", "2026-01-05", "2026-12-31");
    P = (await list(past)).phases[0]!.id;
    Q = await mkPhase("Q", "2026-01-12", past);
  });

  it("defers the clock in a blocked phase and starts it when the phase unblocks", async () => {
    const p1 = (await mkTask(P, "2026-01-05", "2026-01-09", {}, past)).task;
    await link(Q, P);
    const q1 = (await mkTask(Q, "2026-01-12", "2026-01-16", { quadrant: "do" }, past)).task;
    expect(q1).toMatchObject({ slaStartedAt: null, slaDueDate: null, slaStatus: "not_started" });

    const done = (await (await patch(p1.id, { status: "done" })).json()) as TaskResultDTO;
    const unblocked = done.phases.find((p) => p.id === Q)!;
    expect(unblocked.unblockedAt).toEqual(expect.any(String));
    const started = await task(q1.id);
    // Latest of classification, unblocking and phase start: the unblocking.
    expect(started.slaStartedAt).toBe(unblocked.unblockedAt);
    expect(started.slaDueDate).toBe(defaultCalendar.addWorkingDays(unblocked.unblockedAt!.slice(0, 10), 1));
    expect(started.slaStatus).not.toBe("not_started");
  });

  it("re-blocks when a predecessor is reopened or gains a task; started work keeps its clock", async () => {
    const p1 = (await mkTask(P, "2026-01-05", "2026-01-09", { status: "done" }, past)).task;
    await link(Q, P);
    const waiting = (await mkTask(Q, "2026-01-12", "2026-01-16", {}, past)).task;
    const working = (await mkTask(Q, "2026-01-12", "2026-01-16", { status: "in_progress" }, past)).task;
    expect(waiting.slaStartedAt).not.toBeNull();

    // Reopen the predecessor's task: Q waits again.
    const reopened = (await (await patch(p1.id, { status: "todo" })).json()) as TaskResultDTO;
    expect(reopened.phases.find((p) => p.id === Q)).toMatchObject({ isBlocked: true, unblockedAt: null });
    expect(await task(waiting.id)).toMatchObject({ status: "todo", slaStartedAt: null, slaDueDate: null });
    expect(await task(working.id)).toMatchObject({ status: "in_progress", slaStartedAt: working.slaStartedAt, slaDueDate: working.slaDueDate });
    expect((await patch(waiting.id, { status: "in_progress" })).statusCode).toBe(409);
    // Only To do is held back: started work can carry on.
    expect((await patch(working.id, { status: "review" })).statusCode).toBe(200);

    // Done again: Q unblocks and the held clock restarts from the new unblocking.
    const again = (await (await patch(p1.id, { status: "done" })).json()) as TaskResultDTO;
    const q = again.phases.find((p) => p.id === Q)!;
    expect(q.unblockedAt).toEqual(expect.any(String));
    expect((await task(waiting.id)).slaStartedAt).toBe(q.unblockedAt);

    // A new task in the completed predecessor re-blocks Q.
    const added = await mkTask(P, "2026-01-05", "2026-01-09", {}, past);
    expect(added.phases.find((p) => p.id === Q)).toMatchObject({ isBlocked: true });
    expect((await task(waiting.id)).slaStartedAt).toBeNull();
  });

  it("undo of an unblocking change restores the held clocks; redo restores the original unblocking", async () => {
    const p1 = (await mkTask(P, "2026-01-05", "2026-01-09", {}, past)).task;
    await link(Q, P);
    const q1 = (await mkTask(Q, "2026-01-12", "2026-01-16", {}, past)).task;
    unblockCalls.length = 0;
    const done = (await (await patch(p1.id, { status: "done" })).json()) as TaskResultDTO;
    const unblockedAt = done.phases.find((p) => p.id === Q)!.unblockedAt;
    const clock = (await task(q1.id)).slaStartedAt;
    expect(unblockCalls).toEqual([[past, [Q], done.batchId]]);

    const undone = await undo(done.batchId);
    expect(undone.statusCode).toBe(200);
    expect(await phase(Q, past)).toMatchObject({ isBlocked: true, unblockedAt: null });
    expect((await task(q1.id)).slaStartedAt).toBeNull();

    expect((await undo((undone.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(await phase(Q, past)).toMatchObject({ isBlocked: false, unblockedAt });
    expect((await task(q1.id)).slaStartedAt).toBe(clock);
    // Redo restores the earlier unblocking rather than unblocking anew: no second hook call.
    expect(unblockCalls).toHaveLength(1);
  });
});

describe("date shifting through phase dependencies", () => {
  let B: number;
  let C: number;
  let a1: TaskDTO;
  let b1: TaskDTO;
  let c1: TaskDTO;
  beforeEach(async () => {
    B = await mkPhase("B", "2030-01-14");
    C = await mkPhase("C", "2030-01-21");
    a1 = (await mkTask(A, "2030-01-07", "2030-01-11")).task;
    b1 = (await mkTask(B, "2030-01-14", "2030-01-18")).task;
    c1 = (await mkTask(C, "2030-01-21", "2030-01-22")).task;
    await link(B, A);
    await link(C, B);
  });

  it("previews a due-date change that pushes dependents, writing nothing, and the PATCH applies exactly that", async () => {
    const before = await dates();
    const preview = await post(`/api/tasks/${a1.id}/dates/preview`, { dueDate: "2030-01-16" });
    expect(preview.statusCode).toBe(200);
    const p = preview.json() as PhaseMoveResult;
    expect(p.batchId).toBeUndefined();
    expect(p.exceedsProjectEnd).toBe(false);
    expect(p.phaseChanges).toEqual([
      { phaseId: B, oldStart: "2030-01-14", oldEnd: "2030-01-18", newStart: "2030-01-17", newEnd: "2030-01-23", shiftDays: 3 },
      { phaseId: C, oldStart: "2030-01-21", oldEnd: "2030-01-22", newStart: "2030-01-24", newEnd: "2030-01-25", shiftDays: 3 },
    ]);
    expect(p.taskChanges).toEqual([
      { taskId: b1.id, oldStart: "2030-01-14", oldDue: "2030-01-18", newStart: "2030-01-17", newDue: "2030-01-23" },
      { taskId: c1.id, oldStart: "2030-01-21", oldDue: "2030-01-22", newStart: "2030-01-24", newDue: "2030-01-25" },
    ]);
    expect(await dates()).toEqual(before);

    const applied = (await (await patch(a1.id, { dueDate: "2030-01-16" })).json()) as TaskResultDTO;
    expect(applied.phaseChanges).toEqual(p.phaseChanges);
    expect(applied.taskChanges).toEqual(p.taskChanges);
    expect(applied.exceedsProjectEnd).toBe(false);
    expect((await phase(A)).endDate).toBe("2030-01-16");
    expect(await phase(B)).toMatchObject({ startDate: "2030-01-17", endDate: "2030-01-23" });
    expect(await phase(C)).toMatchObject({ startDate: "2030-01-24", endDate: "2030-01-25" });
    // Blocked tasks' clocks follow their phase's new start.
    expect((await task(b1.id)).slaStartedAt).toBeNull();

    // One undo reverts the edit and every shift; redo reapplies it.
    const undone = await undo(applied.batchId);
    expect(undone.statusCode).toBe(200);
    expect(await dates()).toEqual(before);
    expect((await undo((undone.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(await phase(C)).toMatchObject({ startDate: "2030-01-24", endDate: "2030-01-25" });
  });

  it("moving a due date earlier never pulls dependents back", async () => {
    const res = (await (await patch(a1.id, { dueDate: "2030-01-08" })).json()) as TaskResultDTO;
    expect(res.phaseChanges).toEqual([]);
    expect((await phase(B)).startDate).toBe("2030-01-14");
  });

  it("flags when a pushed phase would end after the project", async () => {
    const preview = (await post(`/api/tasks/${a1.id}/dates/preview`, { dueDate: "2030-03-27" })).json() as PhaseMoveResult;
    expect(preview.exceedsProjectEnd).toBe(true);
    expect(preview.phaseChanges.at(-1)!.newEnd! > "2030-03-29").toBe(true);
    const applied = (await (await patch(a1.id, { dueDate: "2030-03-27" })).json()) as TaskResultDTO;
    expect(applied.exceedsProjectEnd).toBe(true);
    expect(applied.phaseChanges).toEqual(preview.phaseChanges);
  });

  it("a new task past a predecessor's end pushes dependents too", async () => {
    const res = await mkTask(A, "2030-01-07", "2030-01-16");
    expect(res.phaseChanges.map((c) => [c.phaseId, c.newStart])).toEqual([
      [B, "2030-01-17"],
      [C, "2030-01-24"],
    ]);
  });

  it("validates the dates preview body", async () => {
    expect((await post(`/api/tasks/${a1.id}/dates/preview`, { status: "done" })).statusCode).toBe(400);
    expect((await post(`/api/tasks/${a1.id}/dates/preview`, {})).statusCode).toBe(400);
    expect((await post(`/api/tasks/${a1.id}/dates/preview`, { startDate: "2030-01-10", dueDate: "2030-01-09" })).statusCode).toBe(400);
    expect((await post(`/api/tasks/999/dates/preview`, { dueDate: "2030-01-09" })).statusCode).toBe(404);
  });

  it("shifts a whole phase with its tasks and dependents; preview equals apply; undo and redo", async () => {
    const before = await dates();
    const preview = (await post(`/api/phases/${B}/move/preview`, { startDate: "2030-01-21" })).json() as PhaseMoveResult;
    expect(preview.phaseChanges).toEqual([
      { phaseId: B, oldStart: "2030-01-14", oldEnd: "2030-01-18", newStart: "2030-01-21", newEnd: "2030-01-25", shiftDays: 5 },
      { phaseId: C, oldStart: "2030-01-21", oldEnd: "2030-01-22", newStart: "2030-01-28", newEnd: "2030-01-29", shiftDays: 5 },
    ]);
    expect(await dates()).toEqual(before);

    const moved = await post(`/api/phases/${B}/move`, { startDate: "2030-01-21" });
    expect(moved.statusCode).toBe(200);
    const m = moved.json() as PhaseMoveResult;
    expect(m.phaseChanges).toEqual(preview.phaseChanges);
    expect(m.taskChanges).toEqual(preview.taskChanges);
    expect(m.phases.map((p) => p.id).sort()).toEqual([B, C].sort());
    expect(await task(b1.id)).toMatchObject({ startDate: "2030-01-21", dueDate: "2030-01-25" });

    const undone = await undo(m.batchId!);
    expect(undone.statusCode).toBe(200);
    expect(await dates()).toEqual(before);
    expect((await undo((undone.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(await phase(C)).toMatchObject({ startDate: "2030-01-28" });
  });

  it("refuses to start a phase before its predecessor ends; moving earlier doesn't pull dependents", async () => {
    const early = await post(`/api/phases/${B}/move`, { startDate: "2030-01-10" });
    expect(early.statusCode).toBe(409);
    expect(early.json().details).toEqual({ earliestStart: "2030-01-14" });
    expect((await post(`/api/phases/${B}/move/preview`, { startDate: "2030-01-10" })).statusCode).toBe(409);

    await post(`/api/phases/${C}/move`, { startDate: "2030-01-28" });
    const back = (await (await post(`/api/phases/${C}/move`, { startDate: "2030-01-23" })).json()) as PhaseMoveResult;
    expect(back.phaseChanges).toEqual([
      { phaseId: C, oldStart: "2030-01-28", oldEnd: "2030-01-29", newStart: "2030-01-23", newEnd: "2030-01-24", shiftDays: -3 },
    ]);
    // A, with no predecessor, can move earlier freely; B stays put.
    const a = (await (await post(`/api/phases/${A}/move`, { startDate: "2030-01-02" })).json()) as PhaseMoveResult;
    expect(a.phaseChanges.map((c) => c.phaseId)).toEqual([A]);
    expect((await phase(B)).startDate).toBe("2030-01-14");
    expect((await post(`/api/phases/${B}/move`, { startDate: "2030-01-21", endDate: "2030-02-01" })).statusCode).toBe(400);
  });

  it("re-derives not-yet-started SLA clocks when a phase shifts", async () => {
    // A is unblocked and starts in the future, so a1's clock waits for the phase start.
    expect(a1.slaStartedAt).toBe("2030-01-07T00:00:00.000Z");
    await post(`/api/phases/${A}/move`, { startDate: "2030-01-09" });
    expect(await task(a1.id)).toMatchObject({ slaStartedAt: "2030-01-09T00:00:00.000Z", startDate: "2030-01-09", dueDate: "2030-01-15" });
  });

  it("a new link that is already violated pushes the successor; undo puts everything back", async () => {
    const D = await mkPhase("D", "2030-01-07");
    const d1 = (await mkTask(D, "2030-01-07", "2030-01-09")).task;
    const before = await dates();
    const added = await link(D, A);
    expect(added.phaseChanges).toEqual([
      { phaseId: D, oldStart: "2030-01-07", oldEnd: "2030-01-09", newStart: "2030-01-14", newEnd: "2030-01-16", shiftDays: 5 },
    ]);
    // D is now blocked by A, so d1's clock is held.
    expect(await task(d1.id)).toMatchObject({ startDate: "2030-01-14", slaStartedAt: null });
    expect((await undo(added.batchId)).statusCode).toBe(200);
    expect(pairs(await list())).toEqual([
      [A, B],
      [B, C],
    ]);
    expect(await dates()).toEqual(before);
  });
});

describe("deleting a phase with dependencies", () => {
  it("removes its links with it and undo restores the phase and its links", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const C = await mkPhase("C", "2030-01-21");
    await mkTask(A, "2030-01-07", "2030-01-11");
    await link(B, A);
    await link(C, B);
    const res = await del(`/api/phases/${B}`);
    expect(res.statusCode).toBe(200);
    expect((await list()).dependencies).toEqual([]);

    expect((await undo((res.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    const l = await list();
    expect(l.phases.map((p) => p.id)).toEqual([A, B, C]);
    expect(pairs(l)).toEqual([
      [A, B],
      [B, C],
    ]);
    expect(l.phases.find((p) => p.id === B)).toMatchObject({ isBlocked: true, waitingOn: ["General"] });
  });

  it("moving its tasks into another phase can re-block that phase's successors", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const C = await mkPhase("C", "2030-01-21");
    await mkTask(B, "2030-01-14", "2030-01-15");
    await link(C, A);
    expect((await phase(C)).isBlocked).toBe(false); // A is empty, so complete
    const res = (await del(`/api/phases/${B}?moveTasksTo=${A}`)).json() as { phases: PhaseDTO[]; phaseChanges: unknown[] };
    expect(res.phases.find((p) => p.id === C)).toMatchObject({ isBlocked: true });
    // A now ends 2030-01-15, so C (starting 2030-01-21) still has room.
    expect(res.phaseChanges).toEqual([]);
  });

  it("refuses to move started tasks into a blocked phase", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const C = await mkPhase("C", "2030-01-21");
    await mkTask(A, "2030-01-07", "2030-01-11");
    await mkTask(B, "2030-01-21", "2030-01-22", { status: "in_progress" });
    await link(C, A);
    expect((await del(`/api/phases/${B}?moveTasksTo=${C}`)).statusCode).toBe(409);
    expect((await list()).phases.map((p) => p.id)).toEqual([A, B, C]);
  });

  it("merges a partly done predecessor into its successor, moving the successor's start earlier; undo restores all", async () => {
    const R = await mkPhase("Research", "2030-01-07");
    const D = await mkPhase("Design", "2030-01-14");
    const E = await mkPhase("Build", "2030-01-21");
    const done = (await mkTask(R, "2030-01-07", "2030-01-08", { status: "done" })).task;
    const started = (await mkTask(R, "2030-01-08", "2030-01-09", { status: "in_progress" })).task;
    const open = (await mkTask(R, "2030-01-09", "2030-01-10")).task;
    const d1 = (await mkTask(D, "2030-01-14", "2030-01-15")).task;
    await link(D, R);
    await link(E, D);
    expect(await phase(D)).toMatchObject({ isBlocked: true, waitingOn: ["Research"] });
    const before = await dates();

    const res = await del(`/api/phases/${R}?moveTasksTo=${D}`);
    expect(res.statusCode).toBe(200);
    const body = res.json() as { phaseChanges: unknown[] };
    // Moving a start earlier pushes nobody; Build, already later, stays put.
    expect(body.phaseChanges).toEqual([]);
    const l = await list();
    expect(l.phases.find((p) => p.id === D)).toMatchObject({
      startDate: "2030-01-07",
      endDate: "2030-01-15",
      isBlocked: false,
      waitingOn: [],
    });
    expect(l.phases.find((p) => p.id === E)).toMatchObject({ startDate: "2030-01-21" });
    expect(pairs(l)).toEqual([[D, E]]);
    expect(l.tasks.filter((t) => t.phaseId === D).map((t) => [t.id, t.status])).toEqual([
      [d1.id, "todo"],
      [done.id, "done"],
      [started.id, "in_progress"],
      [open.id, "todo"],
    ]);
    // Design no longer waits, so the moved To-do task's clock runs.
    expect((await task(open.id)).slaStartedAt).not.toBeNull();

    // Undo restores Research, its link, the tasks and Design's original start in one step.
    expect((await undo((res.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    const restored = await list();
    expect(restored.phases.map((p) => p.id)).toEqual([A, R, D, E]);
    expect(pairs(restored)).toEqual([
      [R, D],
      [D, E],
    ]);
    expect(await dates()).toEqual(before);
    expect(await phase(D)).toMatchObject({ startDate: "2030-01-14", isBlocked: true, waitingOn: ["Research"] });
  });

  it("refuses the merge when another predecessor of the target ends after the moved tasks start", async () => {
    const R = await mkPhase("Research", "2030-01-07");
    const D = await mkPhase("Design", "2030-01-14");
    await mkTask(A, "2030-01-07", "2030-01-11", { status: "done" });
    await mkTask(R, "2030-01-07", "2030-01-09");
    await link(D, R);
    await link(D, A);
    const before = await dates();
    const res = await del(`/api/phases/${R}?moveTasksTo=${D}`);
    expect(res.statusCode).toBe(409);
    expect(res.json().details).toEqual({ earliestStart: "2030-01-14" });
    expect(await dates()).toEqual(before);
    expect(pairs(await list())).toEqual([
      [R, D],
      [A, D],
    ]);
  });

  it("a merge target still waiting on a different incomplete phase refuses started work", async () => {
    const R = await mkPhase("Research", "2030-01-07");
    const D = await mkPhase("Design", "2030-01-14");
    await mkTask(A, "2030-01-07", "2030-01-08");
    await mkTask(R, "2030-01-09", "2030-01-10", { status: "in_progress" });
    await link(D, R);
    await link(D, A);
    const res = await del(`/api/phases/${R}?moveTasksTo=${D}`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/waiting on General/);
    expect((await phase(D)).startDate).toBe("2030-01-14");
    expect(pairs(await list())).toEqual([
      [R, D],
      [A, D],
    ]);
  });

  it("leaves a target that already starts early enough untouched", async () => {
    const R = await mkPhase("Research", "2030-01-14");
    const X = await mkPhase("Other", "2030-01-07");
    await mkTask(R, "2030-01-14", "2030-01-15");
    const res = await del(`/api/phases/${R}?moveTasksTo=${X}`);
    expect(res.statusCode).toBe(200);
    expect(await phase(X)).toMatchObject({ startDate: "2030-01-07", endDate: "2030-01-15" });
    const audit = ctx.db
      .prepare("SELECT COUNT(*) FROM audit_log WHERE batch_id = ? AND entity_type = 'phase' AND entity_id = ?")
      .pluck()
      .get((res.json() as { batchId: string }).batchId, X) as number;
    // Only the order compaction may touch it; its start is not rewritten.
    const row = ctx.db
      .prepare("SELECT new_values FROM audit_log WHERE batch_id = ? AND entity_type = 'phase' AND entity_id = ?")
      .pluck()
      .get((res.json() as { batchId: string }).batchId, X) as string | undefined;
    expect(audit <= 1).toBe(true);
    if (row) expect(JSON.parse(row).start_date).toBe("2030-01-07");
  });

  it("a successor pushed by a phase-delete move is shifted and the delete undoes in one step", async () => {
    const B = await mkPhase("B", "2030-01-07");
    const C = await mkPhase("C", "2030-01-14");
    await mkTask(A, "2030-01-07", "2030-01-11");
    await mkTask(B, "2030-01-07", "2030-01-16");
    await link(C, A);
    const before = await dates();
    const res = await del(`/api/phases/${B}?moveTasksTo=${A}`);
    expect((res.json() as { phaseChanges: { phaseId: number; newStart: string }[] }).phaseChanges).toEqual([
      expect.objectContaining({ phaseId: C, newStart: "2030-01-17" }),
    ]);
    expect((await undo((res.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(await dates()).toEqual(before);
  });
});

describe("undo access for phase dependency changes", () => {
  it("re-checks editor access on undo and redo of links", async () => {
    const eve = await createUser(ctx, "eve@example.com");
    const member = (role: string) => post(`/api/projects/${pid}/members`, { userId: eve.id, role });
    await member("editor");
    const B = await mkPhase("B", "2030-01-21");
    const added = (await post(`/api/phases/${B}/dependencies`, { predecessorId: A }, eve.cookie)).json() as PhaseDependencyResult;

    const undone = await undo(added.batchId, eve.cookie);
    expect(undone.statusCode).toBe(200);
    expect((await list()).dependencies).toEqual([]);

    await member("viewer");
    expect((await undo((undone.json() as { batchId: string }).batchId, eve.cookie)).statusCode).toBe(403);
    expect((await list()).dependencies).toEqual([]);

    await member("editor");
    const moved = (await post(`/api/phases/${B}/move`, { startDate: "2030-01-28" }, eve.cookie)).json() as PhaseMoveResult;
    await del(`/api/projects/${pid}/members/${eve.id}`);
    expect((await undo(moved.batchId!, eve.cookie)).statusCode).toBe(404);
    expect((await phase(B)).startDate).toBe("2030-01-28");
  });
});
