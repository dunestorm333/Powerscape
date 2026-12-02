import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Records calls to the unblock hook (notifications are Task 5's; the hook itself is a no-op).
const unblockCalls = vi.hoisted(() => [] as [number, readonly number[], string][]);
vi.mock("../src/services/phaseEvents.js", () => ({
  phasesUnblocked: (_db: unknown, projectId: number, phaseIds: readonly number[], batchId: string) => {
    unblockCalls.push([projectId, [...phaseIds], batchId]);
  },
}));
import { addDays, type PhaseDTO, type PhaseListDTO, type TaskDTO } from "@powerscape/shared";
import { as, createPhase, createProject, createOutsider, createUser, setup, type TestContext } from "./helpers.js";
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
  // General runs one week, so the phases created below can follow it.
  await setDates(A, "2030-01-07", "2030-01-11");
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
/** Arranges a phase's dates directly, without any side effects. */
async function setDates(id: number, startDate: string, endDate: string) {
  await ctx.db`UPDATE project_phases SET start_date = ${startDate}, end_date = ${endDate} WHERE id = ${id}`;
}
/** A phase running Monday to Friday of the week of `startDate`. */
async function mkPhase(name: string, startDate: string, projectId = pid): Promise<number> {
  return createPhase(ctx, ctx.admin, projectId, name, startDate, addDays(startDate, 4));
}
async function mkTask(phaseId: number, extra: Record<string, unknown> = {}, projectId = pid) {
  const res = await post(`/api/projects/${projectId}/tasks`, { phaseId, title: "T", ...extra });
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
    tasks: l.tasks.map((t) => [t.id, t.reminderAt]),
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

  it("refuses a direct loop back to the predecessor, and refused links change nothing", async () => {
    // The chain drag relies on the same refusals the picker does.
    const B = await mkPhase("B", "2030-01-21");
    await link(B, A);
    const before = await dates();

    const loop = await post(`/api/phases/${A}/dependencies`, { predecessorId: B });
    expect(loop.statusCode).toBe(400);
    expect(loop.json().error).toMatch(/circular/);
    expect((await post(`/api/phases/${A}/dependencies`, { predecessorId: A })).statusCode).toBe(400);
    expect((await post(`/api/phases/${B}/dependencies`, { predecessorId: A })).statusCode).toBe(409);

    expect(pairs(await list())).toEqual([[A, B]]);
    expect(await dates()).toEqual(before);
  });

  it("undoing a new link removes it again", async () => {
    const B = await mkPhase("B", "2030-01-21");
    const added = await link(B, A);
    expect((await undo(added.batchId)).statusCode).toBe(200);
    expect(pairs(await list())).toEqual([]);
    // And the pair can be linked again afterwards.
    await link(B, A);
    expect(pairs(await list())).toEqual([[A, B]]);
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
    const outsider = await createOutsider(ctx, "o@example.com");
    await post(`/api/projects/${pid}/members`, { userId: viewer.id, role: "viewer" });
    const B = await mkPhase("B", "2030-01-21");
    await mkTask(A);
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
    }
    expect((await phase(B)).startDate).toBe("2030-01-21");
  });

  it("removing the last blocking link unblocks the successor; undo blocks it again", async () => {
    const B = await mkPhase("B", "2030-01-14");
    await mkTask(A);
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
    const a1 = (await mkTask(A)).task;
    const b1 = (await mkTask(B)).task;
    const c1 = (await mkTask(C)).task;
    await link(C, A);
    await link(C, B);
    expect(await phase(C)).toMatchObject({ isBlocked: true, waitingOn: ["General", "B"] });

    const gated = await patch(c1.id, { status: "in_progress" });
    expect(gated.statusCode).toBe(409);
    expect(gated.json().error).toMatch(/waiting on General, B/);
    expect((await post(`/api/projects/${pid}/tasks`, { phaseId: C, title: "x", status: "done" })).statusCode).toBe(409);
    // Blocked tasks can still be edited and reclassified.
    expect((await patch(c1.id, { title: "Renamed", isPinned: true })).statusCode).toBe(200);

    await patch(a1.id, { status: "done" });
    expect(await phase(C)).toMatchObject({ isBlocked: true, waitingOn: ["B"], unblockedAt: null });
    expect((await patch(c1.id, { status: "in_progress" })).statusCode).toBe(409);

    const last = (await (await patch(b1.id, { status: "done" })).json()) as TaskResultDTO;
    expect(last.phases.find((p) => p.id === C)).toMatchObject({ isBlocked: false, waitingOn: [], unblockedAt: expect.any(String) });
    expect((await patch(c1.id, { status: "in_progress" })).statusCode).toBe(200);
  });

  it("refuses to move started work into a blocked phase, but To-do tasks may move", async () => {
    const B = await mkPhase("B", "2030-01-14");
    await mkTask(A);
    const started = (await mkTask(A, { status: "in_progress" })).task;
    const todo = (await mkTask(A)).task;
    await link(B, A);
    expect((await patch(started.id, { phaseId: B })).statusCode).toBe(409);
    expect((await patch(todo.id, { phaseId: B })).statusCode).toBe(200);
  });

  it("deleting the last open task of a predecessor unblocks its successors", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const a1 = (await mkTask(A)).task;
    await link(B, A);
    const res = (await del(`/api/tasks/${a1.id}`)).json() as { phases: PhaseDTO[] };
    expect(res.phases.find((p) => p.id === B)).toMatchObject({ isBlocked: false });
  });
});

describe("blocking and unblocking", () => {
  // A project that has already started.
  let past: number;
  let P: number;
  let Q: number;
  beforeEach(async () => {
    past = await createProject(ctx, ctx.admin, "Past", "2026-01-05", "2026-12-31");
    P = (await list(past)).phases[0]!.id;
    Q = await mkPhase("Q", "2026-01-12", past);
  });

  it("unblocks a phase when its predecessor is done", async () => {
    const p1 = (await mkTask(P, {}, past)).task;
    await link(Q, P);
    const q1 = (await mkTask(Q, {}, past)).task;
    expect(q1.status).toBe("todo");

    const done = (await (await patch(p1.id, { status: "done" })).json()) as TaskResultDTO;
    const unblocked = done.phases.find((p) => p.id === Q)!;
    expect(unblocked.unblockedAt).toEqual(expect.any(String));
  });

  it("re-blocks when a predecessor is reopened or gains a task; started work carries on", async () => {
    const p1 = (await mkTask(P, { status: "done" }, past)).task;
    await link(Q, P);
    const waiting = (await mkTask(Q, {}, past)).task;
    const working = (await mkTask(Q, { status: "in_progress" }, past)).task;

    // Reopen the predecessor's task: Q waits again.
    const reopened = (await (await patch(p1.id, { status: "todo" })).json()) as TaskResultDTO;
    expect(reopened.phases.find((p) => p.id === Q)).toMatchObject({ isBlocked: true, unblockedAt: null });
    expect(await task(waiting.id)).toMatchObject({ status: "todo" });
    expect(await task(working.id)).toMatchObject({ status: "in_progress" });
    expect((await patch(waiting.id, { status: "in_progress" })).statusCode).toBe(409);
    // Only To do is held back: started work can carry on.
    expect((await patch(working.id, { status: "review" })).statusCode).toBe(200);

    // Done again: Q unblocks anew.
    const again = (await (await patch(p1.id, { status: "done" })).json()) as TaskResultDTO;
    const q = again.phases.find((p) => p.id === Q)!;
    expect(q.unblockedAt).toEqual(expect.any(String));

    // A new task in the completed predecessor re-blocks Q.
    const added = await mkTask(P, {}, past);
    expect(added.phases.find((p) => p.id === Q)).toMatchObject({ isBlocked: true });
  });

  it("undo of an unblocking change re-blocks the phase; redo restores the original unblocking", async () => {
    const p1 = (await mkTask(P, {}, past)).task;
    await link(Q, P);
    await mkTask(Q, {}, past);
    unblockCalls.length = 0;
    const done = (await (await patch(p1.id, { status: "done" })).json()) as TaskResultDTO;
    const unblockedAt = done.phases.find((p) => p.id === Q)!.unblockedAt;
    expect(unblockCalls).toEqual([[past, [Q], done.batchId]]);

    const undone = await undo(done.batchId);
    expect(undone.statusCode).toBe(200);
    expect(await phase(Q, past)).toMatchObject({ isBlocked: true, unblockedAt: null });

    expect((await undo((undone.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(await phase(Q, past)).toMatchObject({ isBlocked: false, unblockedAt });
    // Redo restores the earlier unblocking rather than unblocking anew: no second hook call.
    expect(unblockCalls).toHaveLength(1);
  });
});

describe("moving phases through phase dependencies", () => {
  let B: number;
  let C: number;
  let a1: TaskDTO;
  let b1: TaskDTO;
  let c1: TaskDTO;
  beforeEach(async () => {
    B = await mkPhase("B", "2030-01-14"); // Mon 14 .. Fri 18
    C = await mkPhase("C", "2030-01-21");
    await setDates(C, "2030-01-21", "2030-01-22");
    a1 = (await mkTask(A, { reminderAt: "2030-01-11T09:00" })).task;
    b1 = (await mkTask(B, { reminderAt: "2030-01-18T15:30" })).task;
    c1 = (await mkTask(C, { reminderAt: "2030-01-22T09:00" })).task;
    await link(B, A);
    await link(C, B);
  });

  it("previews an end date change that pushes dependents, writing nothing, and the move applies exactly that", async () => {
    const before = await dates();
    const preview = await post(`/api/phases/${A}/move/preview`, { endDate: "2030-01-16" });
    expect(preview.statusCode).toBe(200);
    const p = preview.json() as PhaseMoveResult;
    expect(p.batchId).toBeUndefined();
    expect(p.exceedsProjectEnd).toBe(false);
    expect(p.phaseChanges).toEqual([
      { phaseId: A, oldStart: "2030-01-07", oldEnd: "2030-01-11", newStart: "2030-01-07", newEnd: "2030-01-16", shiftDays: 0 },
      { phaseId: B, oldStart: "2030-01-14", oldEnd: "2030-01-18", newStart: "2030-01-17", newEnd: "2030-01-23", shiftDays: 3 },
      { phaseId: C, oldStart: "2030-01-21", oldEnd: "2030-01-22", newStart: "2030-01-24", newEnd: "2030-01-25", shiftDays: 3 },
    ]);
    // Reminders move with the phases that shifted (keeping their time); A's start didn't move.
    expect(p.reminderChanges).toEqual([
      { taskId: b1.id, oldReminder: "2030-01-18T15:30", newReminder: "2030-01-23T15:30" },
      { taskId: c1.id, oldReminder: "2030-01-22T09:00", newReminder: "2030-01-25T09:00" },
    ]);
    expect(await dates()).toEqual(before);

    const applied = (await (await post(`/api/phases/${A}/move`, { endDate: "2030-01-16" })).json()) as PhaseMoveResult & { batchId: string };
    expect(applied.phaseChanges).toEqual(p.phaseChanges);
    expect(applied.reminderChanges).toEqual(p.reminderChanges);
    expect(await phase(A)).toMatchObject({ startDate: "2030-01-07", endDate: "2030-01-16" });
    expect(await phase(B)).toMatchObject({ startDate: "2030-01-17", endDate: "2030-01-23" });
    expect(await phase(C)).toMatchObject({ startDate: "2030-01-24", endDate: "2030-01-25" });
    expect(await task(b1.id)).toMatchObject({ reminderAt: "2030-01-23T15:30" });
    expect(await task(a1.id)).toMatchObject({ reminderAt: "2030-01-11T09:00" });

    // One undo reverts the move and every shift; redo reapplies it.
    const undone = await undo(applied.batchId);
    expect(undone.statusCode).toBe(200);
    expect(await dates()).toEqual(before);
    expect((await undo((undone.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(await phase(C)).toMatchObject({ startDate: "2030-01-24", endDate: "2030-01-25" });
    expect(await task(c1.id)).toMatchObject({ reminderAt: "2030-01-25T09:00" });
  });

  it("dragging a phase moves both dates and its reminders by the start's working days", async () => {
    const res = (await (await post(`/api/phases/${A}/move`, { startDate: "2030-01-09", endDate: "2030-01-15" })).json()) as PhaseMoveResult;
    expect(res.phaseChanges[0]).toEqual({
      phaseId: A,
      oldStart: "2030-01-07",
      oldEnd: "2030-01-11",
      newStart: "2030-01-09",
      newEnd: "2030-01-15",
      shiftDays: 2,
    });
    expect(await task(a1.id)).toMatchObject({ reminderAt: "2030-01-15T09:00" });
    // A ends Tue 15: B starts Wed 16.
    expect(await phase(B)).toMatchObject({ startDate: "2030-01-16" });
  });

  it("only moves open tasks' reminders: done tasks keep theirs", async () => {
    await patch(a1.id, { status: "done" }); // unblocks B
    expect((await patch(b1.id, { status: "done" })).statusCode).toBe(200);
    await post(`/api/phases/${A}/move`, { endDate: "2030-01-16" });
    expect(await task(b1.id)).toMatchObject({ reminderAt: "2030-01-18T15:30" });
    expect(await phase(B)).toMatchObject({ startDate: "2030-01-17" });
  });

  it("moving an end earlier never pulls dependents back", async () => {
    const res = (await (await post(`/api/phases/${A}/move`, { endDate: "2030-01-09" })).json()) as PhaseMoveResult;
    expect(res.phaseChanges.map((c) => c.phaseId)).toEqual([A]);
    expect((await phase(B)).startDate).toBe("2030-01-14");
  });

  it("flags when a pushed phase would end after the project", async () => {
    const preview = (await post(`/api/phases/${A}/move/preview`, { endDate: "2030-03-27" })).json() as PhaseMoveResult;
    expect(preview.exceedsProjectEnd).toBe(true);
    expect(preview.phaseChanges.at(-1)!.newEnd > "2030-03-29").toBe(true);
    const applied = (await post(`/api/phases/${A}/move`, { endDate: "2030-03-27" })).json() as PhaseMoveResult;
    expect(applied.exceedsProjectEnd).toBe(true);
    expect(applied.phaseChanges).toEqual(preview.phaseChanges);
  });

  it("a phase can't start before its predecessors end", async () => {
    const before = await dates();
    const refused = await post(`/api/phases/${B}/move`, { startDate: "2030-01-11" });
    expect(refused.statusCode).toBe(409);
    // A ends on Friday 2030-01-11; the Saturday after counts as after it.
    expect(refused.json().details).toMatchObject({ earliestStart: "2030-01-12" });
    expect((await post(`/api/phases/${B}/move/preview`, { startDate: "2030-01-11" })).statusCode).toBe(409);
    expect(await dates()).toEqual(before);
    // The earliest start itself is fine.
    expect((await post(`/api/phases/${B}/move`, { startDate: "2030-01-14", endDate: "2030-01-17" })).statusCode).toBe(200);
  });

  it("validates the move body", async () => {
    expect((await post(`/api/phases/${A}/move`, {})).statusCode).toBe(400);
    expect((await post(`/api/phases/${A}/move`, { name: "x" })).statusCode).toBe(400);
    expect((await post(`/api/phases/${A}/move`, { startDate: "2030-01-10", endDate: "2030-01-09" })).statusCode).toBe(400);
    // Only the start, after the current end.
    expect((await post(`/api/phases/${A}/move`, { startDate: "2030-01-14" })).statusCode).toBe(400);
    expect((await post(`/api/phases/999/move`, { endDate: "2030-01-09" })).statusCode).toBe(404);
  });

  it("a new link that is already violated pushes the successor and its reminders; undo puts everything back", async () => {
    const D = await mkPhase("D", "2030-01-07");
    await setDates(D, "2030-01-07", "2030-01-09");
    const d1 = (await mkTask(D, { reminderAt: "2030-01-09T10:15" })).task;
    const before = await dates();
    const added = await link(D, A);
    expect(added.phaseChanges).toEqual([
      { phaseId: D, oldStart: "2030-01-07", oldEnd: "2030-01-09", newStart: "2030-01-14", newEnd: "2030-01-16", shiftDays: 5 },
    ]);
    expect(await task(d1.id)).toMatchObject({ reminderAt: "2030-01-16T10:15" });
    expect((await undo(added.batchId)).statusCode).toBe(200);
    expect(pairs(await list())).toEqual([
      [A, B],
      [B, C],
    ]);
    expect(await dates()).toEqual(before);
  });

  it("task changes never move phases: adding, finishing or re-timing a task leaves every phase alone", async () => {
    const before = (await dates()).phases;
    await mkTask(A, { reminderAt: "2031-01-01T09:00" });
    await patch(a1.id, { reminderAt: "2040-01-01T09:00" });
    await patch(a1.id, { status: "done" });
    expect((await dates()).phases).toEqual(before);
  });
});

describe("scheduling several phases at once", () => {
  let B: number;
  let C: number;
  let a1: TaskDTO;
  let b1: TaskDTO;
  let c1: TaskDTO;
  const schedule = (phases: { id: number; startDate: string; endDate: string }[], cookie = ctx.admin, projectId = pid) =>
    post(`/api/projects/${projectId}/phases/schedule`, { phases }, cookie);
  const preview = (phases: { id: number; startDate: string; endDate: string }[], cookie = ctx.admin, projectId = pid) =>
    post(`/api/projects/${projectId}/phases/schedule/preview`, { phases }, cookie);
  const projectDates = async (id = pid) =>
    (
      (await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${id}` })).json() as {
        project: { startDate: string; predictedEndDate: string };
      }
    ).project;

  beforeEach(async () => {
    B = await mkPhase("B", "2030-01-14"); // Mon 14 .. Fri 18
    C = await mkPhase("C", "2030-01-21"); // Mon 21 .. Fri 25
    a1 = (await mkTask(A, { reminderAt: "2030-01-11T09:00" })).task;
    b1 = (await mkTask(B, { reminderAt: "2030-01-18T15:30" })).task;
    c1 = (await mkTask(C, { reminderAt: "2030-01-22T09:00" })).task;
  });

  it("applies every date as entered, moves reminders with their phases, and undoes in one step", async () => {
    const before = await dates();
    const edits = [
      { id: A, startDate: "2030-01-08", endDate: "2030-01-10" },
      { id: C, startDate: "2030-01-23", endDate: "2030-01-30" },
    ];
    const planned = (await preview(edits)).json() as PhaseMoveResult;
    expect(await dates()).toEqual(before);

    const res = await schedule(edits);
    expect(res.statusCode).toBe(200);
    const applied = res.json() as PhaseMoveResult & { batchId: string };
    expect(applied.phaseChanges).toEqual(planned.phaseChanges);
    expect(applied.phaseChanges.map((c) => c.phaseId)).toEqual([A, C]);
    expect(await phase(A)).toMatchObject({ startDate: "2030-01-08", endDate: "2030-01-10" });
    expect(await phase(B)).toMatchObject({ startDate: "2030-01-14", endDate: "2030-01-18" });
    expect(await phase(C)).toMatchObject({ startDate: "2030-01-23", endDate: "2030-01-30" });
    expect(await task(a1.id)).toMatchObject({ reminderAt: "2030-01-14T09:00" });
    expect(await task(c1.id)).toMatchObject({ reminderAt: "2030-01-24T09:00" });
    expect(await task(b1.id)).toMatchObject({ reminderAt: "2030-01-18T15:30" });

    const undone = await undo(applied.batchId);
    expect(undone.statusCode).toBe(200);
    expect(await dates()).toEqual(before);
    expect(await task(c1.id)).toMatchObject({ reminderAt: "2030-01-22T09:00" });
    expect((await undo((undone.json() as { batchId: string }).batchId)).statusCode).toBe(200);
    expect(await phase(C)).toMatchObject({ startDate: "2030-01-23", endDate: "2030-01-30" });
  });

  it("pushes only the phases that wait on an edited one, and never an edited phase", async () => {
    await link(B, A);
    await link(C, B);
    const res = (await (await schedule([{ id: A, startDate: "2030-01-07", endDate: "2030-01-16" }])).json()) as PhaseMoveResult;
    expect(res.phaseChanges.map((c) => c.phaseId)).toEqual([A, B, C]);
    expect(await phase(B)).toMatchObject({ startDate: "2030-01-17", endDate: "2030-01-23" });
    expect(await phase(C)).toMatchObject({ startDate: "2030-01-24", endDate: "2030-01-30" });
    // A phase edited in the same save keeps its dates when they already satisfy the dependency.
    const again = await schedule([
      { id: A, startDate: "2030-01-07", endDate: "2030-01-18" },
      { id: B, startDate: "2030-01-22", endDate: "2030-01-25" },
    ]);
    expect(again.statusCode).toBe(200);
    expect(await phase(B)).toMatchObject({ startDate: "2030-01-22", endDate: "2030-01-25" });
  });

  it("refuses edits that break a dependency between the edited phases, naming the earliest start", async () => {
    await link(B, A);
    const before = await dates();
    const refused = await schedule([
      { id: A, startDate: "2030-01-07", endDate: "2030-01-16" },
      { id: B, startDate: "2030-01-14", endDate: "2030-01-17" },
    ]);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().details).toMatchObject({ earliestStart: "2030-01-17" });
    expect((await preview([
      { id: A, startDate: "2030-01-07", endDate: "2030-01-16" },
      { id: B, startDate: "2030-01-14", endDate: "2030-01-17" },
    ])).statusCode).toBe(409);
    expect(await dates()).toEqual(before);
  });

  it("flags a phase now ending after the project, and extends the project start for an earlier phase", async () => {
    const late = (await (await schedule([{ id: C, startDate: "2030-03-25", endDate: "2030-04-05" }])).json()) as PhaseMoveResult;
    expect(late.exceedsProjectEnd).toBe(true);
    const early = (await (await schedule([{ id: A, startDate: "2030-01-02", endDate: "2030-01-11" }])).json()) as PhaseMoveResult & {
      projectStartChange: unknown;
    };
    expect(early.projectStartChange).toEqual({ oldStart: "2030-01-07", newStart: "2030-01-02" });
  });

  it("does nothing for dates that already match", async () => {
    const res = (await (await schedule([{ id: A, startDate: "2030-01-07", endDate: "2030-01-11" }])).json()) as PhaseMoveResult;
    expect(res.phaseChanges).toEqual([]);
  });

  it("validates the body and treats other projects' phases as not found", async () => {
    const other = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
    const X = (await list(other)).phases[0]!.id;
    expect((await post(`/api/projects/${pid}/phases/schedule`, {})).statusCode).toBe(400);
    expect((await schedule([])).statusCode).toBe(400);
    expect((await schedule([{ id: A, startDate: "2030-01-10", endDate: "2030-01-09" }])).statusCode).toBe(400);
    expect((await schedule([
      { id: A, startDate: "2030-01-07", endDate: "2030-01-09" },
      { id: A, startDate: "2030-01-07", endDate: "2030-01-10" },
    ])).statusCode).toBe(400);
    expect((await post(`/api/projects/${pid}/phases/schedule`, { phases: [{ id: A, startDate: "2030-01-07", endDate: "2030-01-09", name: "x" }] })).statusCode).toBe(400);
    expect((await schedule([{ id: X, startDate: "2030-01-07", endDate: "2030-01-09" }])).statusCode).toBe(404);
    expect((await schedule([{ id: 999, startDate: "2030-01-07", endDate: "2030-01-09" }])).statusCode).toBe(404);
  });

  it("enforces roles: viewers and outsiders can neither preview nor save", async () => {
    const viewer = await createUser(ctx, "v@example.com");
    const outsider = await createOutsider(ctx, "o@example.com");
    await post(`/api/projects/${pid}/members`, { userId: viewer.id, role: "viewer" });
    const edits = [{ id: A, startDate: "2030-01-08", endDate: "2030-01-10" }];
    for (const [cookie, code] of [
      [viewer.cookie, 403],
      [outsider.cookie, 404],
    ] as const) {
      expect((await preview(edits, cookie)).statusCode).toBe(code);
      expect((await schedule(edits, cookie)).statusCode).toBe(code);
    }
    expect((await phase(A)).startDate).toBe("2030-01-07");
  });

  it("sets the project's own dates in the same save, moving its phases with it, and undoes as one step", async () => {
    const before = await dates();
    const beforeProject = await projectDates();
    // The project starts two working days earlier; its phases (and reminders) go with it.
    const edits = [
      { id: A, startDate: "2030-01-03", endDate: "2030-01-07" },
      { id: B, startDate: "2030-01-10", endDate: "2030-01-14" },
      { id: C, startDate: "2030-01-17", endDate: "2030-01-21" },
    ];
    const body = { phases: edits, project: { startDate: "2030-01-03", predictedEndDate: "2030-03-29" } };
    const planned = (await post(`/api/projects/${pid}/phases/schedule/preview`, body)).json() as PhaseMoveResult & {
      projectChanges: { projectId: number }[];
    };
    expect(await projectDates()).toEqual(beforeProject);

    const res = await post(`/api/projects/${pid}/phases/schedule`, body);
    expect(res.statusCode).toBe(200);
    const applied = res.json() as PhaseMoveResult & { projectChanges: { projectId: number }[]; batchId: string };
    expect(applied.projectChanges.map((c) => c.projectId)).toEqual([pid]);
    expect(applied).toMatchObject({ projectChanges: planned.projectChanges });
    expect(await projectDates()).toMatchObject({ startDate: "2030-01-03", predictedEndDate: "2030-03-29" });
    expect(await phase(A)).toMatchObject({ startDate: "2030-01-03", endDate: "2030-01-07" });
    expect(await phase(B)).toMatchObject({ startDate: "2030-01-10", endDate: "2030-01-14" });
    expect(await phase(C)).toMatchObject({ startDate: "2030-01-17", endDate: "2030-01-21" });
    expect(await task(a1.id)).toMatchObject({ reminderAt: "2030-01-09T09:00" });

    expect((await undo(applied.batchId)).statusCode).toBe(200);
    expect(await projectDates()).toMatchObject({ startDate: beforeProject.startDate, predictedEndDate: beforeProject.predictedEndDate });
    expect(await dates()).toEqual(before);
    expect(await task(a1.id)).toMatchObject({ reminderAt: "2030-01-11T09:00" });
  });

  it("also pushes dependent projects when the project's dates change, in the same batch", async () => {
    const beta = await createProject(ctx, ctx.admin, "Beta", "2030-04-01", "2030-04-30");
    expect((await post(`/api/projects/${beta}/dependencies`, { predecessorId: pid })).statusCode).toBe(201);
    const beforeBeta = await projectDates(beta);

    // Moving Alpha's end past Beta's start violates finish -> start, so Beta is pushed later.
    const res = await post(`/api/projects/${pid}/phases/schedule`, {
      phases: [],
      project: { startDate: "2030-01-07", predictedEndDate: "2030-04-12" },
    });
    expect(res.statusCode).toBe(200);
    const applied = res.json() as PhaseMoveResult & { projectChanges: { projectId: number }[]; batchId: string };
    expect(applied.projectChanges.map((c) => c.projectId)).toEqual([pid, beta]);
    expect(await projectDates()).toMatchObject({ startDate: "2030-01-07", predictedEndDate: "2030-04-12" });
    expect((await projectDates(beta)).startDate > "2030-04-12").toBe(true);

    expect((await undo(applied.batchId)).statusCode).toBe(200);
    expect(await projectDates()).toMatchObject({ startDate: "2030-01-07", predictedEndDate: "2030-03-29" });
    expect(await projectDates(beta)).toMatchObject({ startDate: beforeBeta.startDate, predictedEndDate: beforeBeta.predictedEndDate });
  });
});

describe("deleting a phase with dependencies", () => {
  it("removes its links with it and undo restores the phase and its links", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const C = await mkPhase("C", "2030-01-21");
    await mkTask(A);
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
    await mkTask(B);
    await link(C, A);
    expect((await phase(C)).isBlocked).toBe(false); // A is empty, so complete
    const res = (await del(`/api/phases/${B}?moveTasksTo=${A}`)).json() as { phases: PhaseDTO[]; phaseChanges: unknown[] };
    expect(res.phases.find((p) => p.id === C)).toMatchObject({ isBlocked: true });
    // Phases keep their own dates: moving tasks shifts nothing.
    expect(res.phaseChanges).toEqual([]);
    expect(await phase(C)).toMatchObject({ startDate: "2030-01-21" });
  });

  it("refuses to move started tasks into a blocked phase", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const C = await mkPhase("C", "2030-01-21");
    await mkTask(A);
    await mkTask(B, { status: "in_progress" });
    await link(C, A);
    expect((await del(`/api/phases/${B}?moveTasksTo=${C}`)).statusCode).toBe(409);
    expect((await list()).phases.map((p) => p.id)).toEqual([A, B, C]);
  });

  it("merges a partly done predecessor into its successor, which keeps its dates; undo restores all", async () => {
    const R = await mkPhase("Research", "2030-01-07");
    const D = await mkPhase("Design", "2030-01-14");
    const E = await mkPhase("Build", "2030-01-21");
    const done = (await mkTask(R, { status: "done" })).task;
    const started = (await mkTask(R, { status: "in_progress" })).task;
    const open = (await mkTask(R)).task;
    const d1 = (await mkTask(D)).task;
    await link(D, R);
    await link(E, D);
    expect(await phase(D)).toMatchObject({ isBlocked: true, waitingOn: ["Research"] });
    const before = await dates();

    const res = await del(`/api/phases/${R}?moveTasksTo=${D}`);
    expect(res.statusCode).toBe(200);
    const l = await list();
    expect(l.phases.find((p) => p.id === D)).toMatchObject({
      startDate: "2030-01-14",
      endDate: "2030-01-18",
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

  it("a merge target still waiting on a different incomplete phase refuses started work", async () => {
    const R = await mkPhase("Research", "2030-01-07");
    const D = await mkPhase("Design", "2030-01-14");
    await mkTask(A);
    await mkTask(R, { status: "in_progress" });
    await link(D, R);
    await link(D, A);
    const startBefore = (await phase(D)).startDate;
    const res = await del(`/api/phases/${R}?moveTasksTo=${D}`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/waiting on General/);
    expect((await phase(D)).startDate).toBe(startBefore);
    expect(pairs(await list())).toEqual([
      [R, D],
      [A, D],
    ]);
  });
});

describe("undo access for phase dependency changes", () => {
  it("needs project admin to add or remove a link, and re-checks it on undo and redo", async () => {
    const eve = await createUser(ctx, "eve@example.com");
    const member = (role: string) => post(`/api/projects/${pid}/members`, { userId: eve.id, role });
    await member("editor");
    const C = await mkPhase("C", "2030-01-28");
    // Links shift dates: an editor may neither add nor remove one.
    expect((await post(`/api/phases/${C}/dependencies`, { predecessorId: A }, eve.cookie)).statusCode).toBe(403);
    const own = (await post(`/api/phases/${C}/dependencies`, { predecessorId: A })).json() as PhaseDependencyResult;
    expect((await del(`/api/phases/${C}/dependencies/${own.dependency.id}`, eve.cookie)).statusCode).toBe(403);
    expect((await del(`/api/phases/${C}/dependencies/${own.dependency.id}`)).statusCode).toBe(200);

    await member("admin");
    const B = await mkPhase("B", "2030-01-21");
    const added = (await post(`/api/phases/${B}/dependencies`, { predecessorId: A }, eve.cookie)).json() as PhaseDependencyResult;

    const undone = await undo(added.batchId, eve.cookie);
    expect(undone.statusCode).toBe(200);
    expect((await list()).dependencies).toEqual([]);

    await member("editor");
    expect((await undo((undone.json() as { batchId: string }).batchId, eve.cookie)).statusCode).toBe(403);
    expect((await list()).dependencies).toEqual([]);

    await member("editor");
    const added2 = (
      await post(`/api/projects/${pid}/tasks`, { phaseId: A, title: "x" }, eve.cookie)
    ).json() as TaskResultDTO;
    // Removed from the project, Eve can still read it as a member of its workspace, but not edit.
    await del(`/api/projects/${pid}/members/${eve.id}`);
    expect((await undo(added2.batchId, eve.cookie)).statusCode).toBe(403);
  });
});

describe("whole-chain blocking", () => {
  const blocked = async (id: number) => (await phase(id)).isBlocked;

  it("blocks a phase on every incomplete phase upstream, through a chain of three or more", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const C = await mkPhase("C", "2030-01-21");
    const D = await mkPhase("D", "2030-01-28");
    const a1 = (await mkTask(A)).task;
    await mkTask(B, { status: "done" });
    const c1 = (await mkTask(C)).task;
    const d1 = (await mkTask(D)).task;
    await link(B, A);
    await link(C, B);
    await link(D, C);

    expect(await phase(B)).toMatchObject({ isBlocked: true, waitingOn: ["General"] });
    expect(await phase(C)).toMatchObject({ isBlocked: true, waitingOn: ["General"] });
    expect(await phase(D)).toMatchObject({ isBlocked: true, waitingOn: ["C", "General"] });

    // A finished middle phase does not unlock anything while the first is still open.
    expect(await phase(B)).toMatchObject({ isBlocked: true, progress: { done: 1, total: 1 } });
    expect((await patch(c1.id, { status: "in_progress" })).statusCode).toBe(409);
    await patch(a1.id, { status: "done" });
    expect(await blocked(B)).toBe(false);
    expect(await blocked(C)).toBe(false);
    expect(await phase(D)).toMatchObject({ isBlocked: true, waitingOn: ["C"] });
    expect((await patch(d1.id, { status: "in_progress" })).statusCode).toBe(409);
  });

  it("lists direct phases before indirect ones, and marks which are indirect", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const C = await mkPhase("C", "2030-01-21");
    await mkTask(A);
    await mkTask(B);
    await link(B, A);
    await link(C, B);
    const c = await phase(C);
    expect(c.waitingOn).toEqual(["B", "General"]);
    expect(c.waitingOnIds).toEqual([B, A]);
    expect(c.waitingOnIndirectIds).toEqual([A]);
    // Stored links are unchanged: only the direct ones exist.
    expect(pairs(await list())).toEqual([
      [A, B],
      [B, C],
    ]);
  });

  it("waits on all chains that converge, and unlocks only when the last one completes", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const X = await mkPhase("X", "2030-01-14");
    const Y = await mkPhase("Y", "2030-01-21");
    const C = await mkPhase("C", "2030-01-28");
    const a1 = (await mkTask(A)).task;
    await mkTask(B, { status: "done" });
    const x1 = (await mkTask(X)).task;
    await mkTask(Y, { status: "done" });
    const c1 = (await mkTask(C)).task;
    await link(B, A); // chain 1: A -> B -> C
    await link(C, B);
    await link(Y, X); // chain 2: X -> Y -> C
    await link(C, Y);
    expect((await phase(C)).waitingOn.sort()).toEqual(["General", "X"]);

    unblockCalls.length = 0;
    await patch(a1.id, { status: "done" });
    expect(await phase(C)).toMatchObject({ isBlocked: true, waitingOn: ["X"], unblockedAt: null });
    expect(unblockCalls.filter((c) => c[1].includes(C))).toEqual([]);

    const last = (await (await patch(x1.id, { status: "done" })).json()) as TaskResultDTO;
    expect(last.phases.find((p) => p.id === C)).toMatchObject({ isBlocked: false, unblockedAt: expect.any(String) });
    expect(unblockCalls.filter((c) => c[1].includes(C))).toHaveLength(1);
    expect((await patch(c1.id, { status: "in_progress" })).statusCode).toBe(200);
  });

  it("an empty middle phase does not let a phase skip the chain", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const C = await mkPhase("C", "2030-01-21");
    const a1 = (await mkTask(A)).task;
    const c1 = (await mkTask(C)).task;
    await link(B, A);
    await link(C, B);
    // B is empty but blocked by A, so it is not complete for C.
    expect(await phase(B)).toMatchObject({ isBlocked: true, waitingOn: ["General"] });
    expect(await phase(C)).toMatchObject({ isBlocked: true, waitingOn: ["General"] });
    expect((await patch(c1.id, { status: "in_progress" })).statusCode).toBe(409);

    await patch(a1.id, { status: "done" });
    expect(await blocked(B)).toBe(false);
    expect(await blocked(C)).toBe(false);

    // Unblocked and empty, it counts as complete for its successors.
    const D = await mkPhase("D", "2030-01-28");
    const E = await mkPhase("E", "2030-02-04");
    await link(E, D);
    expect(await blocked(E)).toBe(false);
  });

  it("handles a diamond: the join waits on the root through both arms, and unlocks once", async () => {
    const L = await mkPhase("L", "2030-01-14");
    const R = await mkPhase("R", "2030-01-14");
    const J = await mkPhase("J", "2030-01-21");
    const a1 = (await mkTask(A)).task;
    await mkTask(L, { status: "done" });
    await mkTask(R, { status: "done" });
    await mkTask(J);
    await link(L, A);
    await link(R, A);
    await link(J, L);
    await link(J, R);
    const j = await phase(J);
    // The finished arms don't block; the open root does, and is listed once despite two paths.
    expect(j.waitingOn).toEqual(["General"]);
    expect(j.waitingOnIndirectIds).toEqual([A]);

    unblockCalls.length = 0;
    expect(await phase(J)).toMatchObject({ isBlocked: true, waitingOn: ["General"] });
    await patch(a1.id, { status: "done" });
    expect(await phase(J)).toMatchObject({ isBlocked: false, unblockedAt: expect.any(String) });
    expect(unblockCalls.flatMap((c) => c[1]).filter((id) => id === J)).toHaveLength(1);
  });

  it("re-blocks every downstream phase when an upstream task is reopened or added; started work stays", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const C = await mkPhase("C", "2030-01-21");
    const a1 = (await mkTask(A, { status: "done" })).task;
    await mkTask(B, { status: "done" });
    await link(B, A);
    await link(C, B);
    const waiting = (await mkTask(C)).task;
    const working = (await mkTask(C, { status: "in_progress" })).task;
    expect(await blocked(C)).toBe(false);

    const reopened = (await (await patch(a1.id, { status: "todo" })).json()) as TaskResultDTO;
    expect(reopened.phases.find((p) => p.id === C)).toMatchObject({ isBlocked: true, waitingOn: ["General"], unblockedAt: null });
    expect(await task(waiting.id)).toMatchObject({ status: "todo" });
    expect(await task(working.id)).toMatchObject({ status: "in_progress" });
    expect((await patch(waiting.id, { status: "in_progress" })).statusCode).toBe(409);
    expect((await patch(working.id, { status: "review" })).statusCode).toBe(200);

    await patch(a1.id, { status: "done" });
    expect(await blocked(C)).toBe(false);
    const added = await mkTask(A);
    expect(added.phases.find((p) => p.id === C)).toMatchObject({ isBlocked: true });
    expect(await blocked(B)).toBe(true);
  });

  it("re-blocks from a reopened sub-task, including the Done to Review revert of its parent", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const C = await mkPhase("C", "2030-01-21");
    const parent = (await mkTask(A)).task;
    const sub = (await mkTask(A, { parentId: parent.id })).task;
    await patch(sub.id, { status: "done" });
    await patch(parent.id, { status: "done" });
    await mkTask(B, { status: "done" });
    await link(B, A);
    await link(C, B);
    await mkTask(C);
    expect(await blocked(C)).toBe(false);

    await patch(sub.id, { status: "todo" });
    expect(await task(parent.id)).toMatchObject({ status: "review" });
    expect(await phase(C)).toMatchObject({ isBlocked: true, waitingOn: ["General"] });
  });

  it("undo of the unlocking step blocks the whole chain again", async () => {
    const B = await mkPhase("B", "2030-01-14");
    const C = await mkPhase("C", "2030-01-21");
    const a1 = (await mkTask(A)).task;
    await mkTask(C);
    await link(B, A);
    await link(C, B);
    const done = (await (await patch(a1.id, { status: "done" })).json()) as TaskResultDTO;
    expect(await blocked(C)).toBe(false);
    expect((await undo(done.batchId)).statusCode).toBe(200);
    expect(await phase(C)).toMatchObject({ isBlocked: true, unblockedAt: null });
  });

  it("does not affect the personal board, which has no phase dependencies", async () => {
    const board = (await as(ctx, ctx.admin, { method: "GET", url: "/api/personal-project" })).json() as { id: number };
    const phases = (await list(board.id)).phases;
    expect(phases.length).toBeGreaterThan(0);
    for (const p of phases) expect(p).toMatchObject({ isBlocked: false, waitingOn: [], waitingOnIds: [] });
    const t = (await mkTask(phases[0]!.id, { status: "in_progress" }, board.id)).task;
    expect(t.status).toBe("in_progress");
  });
});
