import { describe, expect, it } from "vitest";
import { createWorkingCalendar } from "./calendar.js";
import {
  defaultPhaseDates,
  isPhaseBehind,
  isPhaseOverdue,
  earliestPhaseStart,
  incompleteUpstream,
  isPhaseComplete,
  phaseEscalation,
  phaseProgress,
  previewPhaseMove,
  previewPhaseSchedule,
  progressOf,
  projectProgress,
  shiftDependentPhases,
  type SchedulablePhase,
  type SchedulableTask,
  type TaskStatus,
} from "./phases.js";
import {
  phaseCreateSchema,
  phaseMoveSchema,
  phaseScheduleSchema,
  phaseUpdateSchema,
  taskCreateSchema,
  taskUpdateSchema,
} from "./schemas.js";

// 2026-01-05 is a Monday.
const cal = createWorkingCalendar();

const tasks = (done: number, open: number) =>
  [...Array(done).fill("done"), ...Array(open).fill("todo")].map((status: TaskStatus) => ({ status }));

describe("progress", () => {
  it("is done / total", () => {
    expect(phaseProgress(tasks(8, 2))).toEqual({ done: 8, total: 10, percent: 80 });
  });

  it("drops when a task is added or reopened", () => {
    expect(phaseProgress(tasks(8, 3)).percent).toBe(73);
    expect(phaseProgress(tasks(7, 3)).percent).toBe(70);
  });

  it("has no percentage for an empty phase, which still counts as complete", () => {
    const p = phaseProgress([]);
    expect(p).toEqual({ done: 0, total: 0, percent: null });
    expect(isPhaseComplete(p)).toBe(true);
  });

  it("is complete only when every task is done", () => {
    expect(isPhaseComplete(phaseProgress(tasks(3, 0)))).toBe(true);
    expect(isPhaseComplete(phaseProgress(tasks(2, 1)))).toBe(false);
  });

  it("rolls up as done / total across phases, not an average", () => {
    expect(projectProgress([progressOf(8, 10), progressOf(2, 10)]).percent).toBe(50);
    // 1/1 and 0/9 is 10%, not the 50% an average of percentages would give.
    expect(projectProgress([progressOf(1, 1), progressOf(0, 9)]).percent).toBe(10);
  });

  it("ignores empty phases in the roll-up and is null when the project has no tasks", () => {
    expect(projectProgress([progressOf(1, 2), progressOf(0, 0)]).percent).toBe(50);
    expect(projectProgress([progressOf(0, 0)]).percent).toBeNull();
    expect(projectProgress([]).percent).toBeNull();
  });
});

describe("default phase dates", () => {
  it("start and end on the working day after the previous phase ends", () => {
    // Friday 2026-01-16 -> Monday 19th (both start and end).
    expect(defaultPhaseDates("2026-01-16", cal)).toEqual({ startDate: "2026-01-19", endDate: "2026-01-19" });
    // Wednesday -> Thursday, the same day.
    expect(defaultPhaseDates("2026-01-14", cal)).toEqual({ startDate: "2026-01-15", endDate: "2026-01-15" });
  });
});

describe("isPhaseBehind", () => {
  const phase = { startDate: "2026-01-05", endDate: "2026-01-16" }; // 9 working days

  it("is behind when less is done than the elapsed share of the phase's own dates", () => {
    expect(isPhaseBehind(phase, progressOf(1, 10), "2026-01-14", cal)).toBe(true);
    expect(isPhaseBehind(phase, progressOf(8, 10), "2026-01-14", cal)).toBe(false);
  });

  it("is behind once past the end with open tasks, and never when empty, undated or not started", () => {
    expect(isPhaseBehind(phase, progressOf(9, 10), "2026-01-20", cal)).toBe(true);
    expect(isPhaseBehind(phase, progressOf(10, 10), "2026-01-20", cal)).toBe(false);
    expect(isPhaseBehind(phase, progressOf(0, 0), "2026-01-20", cal)).toBe(false);
    expect(isPhaseBehind({ startDate: null, endDate: null }, progressOf(0, 3), "2026-01-20", cal)).toBe(false);
    expect(isPhaseBehind(phase, progressOf(0, 10), "2026-01-05", cal)).toBe(false);
  });
});

describe("phaseEscalation", () => {
  const phase = { startDate: "2026-01-05", endDate: "2026-01-16" }; // Mon to Fri, 9 working days

  it("is on track while enough is done for the time elapsed", () => {
    expect(phaseEscalation(phase, progressOf(8, 10), "2026-01-14", cal)).toBe("on_track");
  });

  it("is behind when less is done than the elapsed share, before the end date", () => {
    expect(phaseEscalation(phase, progressOf(1, 10), "2026-01-14", cal)).toBe("behind");
  });

  it("is behind, not overdue, on the end date itself with tasks open", () => {
    expect(phaseEscalation(phase, progressOf(9, 10), "2026-01-16", cal)).toBe("behind");
    expect(phaseEscalation(phase, progressOf(10, 10), "2026-01-16", cal)).toBe("on_track");
  });

  it("is overdue the day after the end date with a task still open", () => {
    expect(phaseEscalation(phase, progressOf(9, 10), "2026-01-17", cal)).toBe("overdue");
    expect(phaseEscalation(phase, progressOf(0, 1), "2026-03-01", cal)).toBe("overdue");
  });

  it("is never overdue or behind when empty or all done", () => {
    expect(phaseEscalation(phase, progressOf(0, 0), "2026-01-20", cal)).toBe("on_track");
    expect(phaseEscalation(phase, progressOf(0, 0), "2026-01-14", cal)).toBe("on_track");
    expect(phaseEscalation(phase, progressOf(10, 10), "2026-01-20", cal)).toBe("on_track");
  });

  it("is on track before the start, including a start in the future", () => {
    expect(phaseEscalation(phase, progressOf(0, 10), "2026-01-05", cal)).toBe("on_track");
    expect(phaseEscalation({ startDate: "2027-01-04", endDate: "2027-02-01" }, progressOf(0, 10), "2026-01-14", cal)).toBe("on_track");
  });

  it("is on track for undated phases (personal board, backlog)", () => {
    expect(phaseEscalation({ startDate: null, endDate: null }, progressOf(0, 3), "2026-01-20", cal)).toBe("on_track");
  });

  it("agrees with isPhaseOverdue", () => {
    expect(isPhaseOverdue(phase, progressOf(1, 2), "2026-01-17")).toBe(true);
    expect(isPhaseOverdue(phase, progressOf(1, 2), "2026-01-16")).toBe(false);
    expect(isPhaseOverdue(phase, progressOf(2, 2), "2026-01-17")).toBe(false);
    expect(isPhaseOverdue({ endDate: null }, progressOf(0, 2), "2026-01-17")).toBe(false);
  });
});

describe("previewPhaseMove", () => {
  const phases: SchedulablePhase[] = [
    { id: 1, startDate: "2026-01-05", endDate: "2026-01-09" },
    { id: 2, startDate: "2026-01-12", endDate: "2026-01-16" },
    { id: 3, startDate: "2026-01-19", endDate: "2026-01-23" },
  ];
  const allTasks: SchedulableTask[] = [
    { id: 10, phaseId: 1, reminderAt: "2026-01-09T09:00" },
    { id: 20, phaseId: 2, reminderAt: "2026-01-14T15:30" },
    { id: 21, phaseId: 2, reminderAt: null },
  ];
  const deps = [
    { sourcePhaseId: 1, targetPhaseId: 2 },
    { sourcePhaseId: 2, targetPhaseId: 3 },
  ];

  it("moves a phase and carries its reminders by the same working days, keeping their time", () => {
    const r = previewPhaseMove(1, "2026-01-07", "2026-01-13", phases, allTasks, [], cal);
    expect(r.phaseChanges).toEqual([
      { phaseId: 1, oldStart: "2026-01-05", oldEnd: "2026-01-09", newStart: "2026-01-07", newEnd: "2026-01-13", shiftDays: 2 },
    ]);
    expect(r.reminderChanges).toEqual([{ taskId: 10, oldReminder: "2026-01-09T09:00", newReminder: "2026-01-13T09:00" }]);
  });

  it("changing only the end shifts dependents from the new end but leaves reminders alone", () => {
    const r = previewPhaseMove(1, "2026-01-05", "2026-01-14", phases, allTasks, deps, cal);
    expect(r.phaseChanges[0]).toMatchObject({ phaseId: 1, newStart: "2026-01-05", newEnd: "2026-01-14", shiftDays: 0 });
    expect(r.phaseChanges.slice(1).map((c) => [c.phaseId, c.newStart, c.newEnd])).toEqual([
      [2, "2026-01-15", "2026-01-21"],
      [3, "2026-01-22", "2026-01-28"],
    ]);
    // Phase 2 moved 3 working days, so its reminder follows.
    expect(r.reminderChanges).toEqual([{ taskId: 20, oldReminder: "2026-01-14T15:30", newReminder: "2026-01-19T15:30" }]);
  });

  it("pushes dependents through finish -> start, each keeping its length", () => {
    const r = previewPhaseMove(1, "2026-01-12", "2026-01-16", phases, allTasks, deps, cal);
    expect(r.phaseChanges.map((c) => c.phaseId)).toEqual([1, 2, 3]);
    expect(r.phaseChanges[1]).toMatchObject({ newStart: "2026-01-19", newEnd: "2026-01-23", shiftDays: 5 });
    expect(r.phaseChanges[2]).toMatchObject({ newStart: "2026-01-26", newEnd: "2026-01-30", shiftDays: 5 });
    expect(r.reminderChanges.map((c) => [c.taskId, c.newReminder])).toEqual([
      [10, "2026-01-16T09:00"],
      [20, "2026-01-21T15:30"],
    ]);
  });

  it("does not move a dependent that already has room", () => {
    const gap: SchedulablePhase[] = [phases[0]!, { id: 2, startDate: "2026-01-19", endDate: "2026-01-23" }];
    const r = previewPhaseMove(1, "2026-01-06", "2026-01-12", gap, [], deps.slice(0, 1), cal);
    expect(r.phaseChanges.map((c) => c.phaseId)).toEqual([1]);
  });

  it("handles multiple predecessors (waits for the latest)", () => {
    const ps: SchedulablePhase[] = [
      { id: 1, startDate: "2026-01-05", endDate: "2026-01-06" },
      { id: 2, startDate: "2026-01-05", endDate: "2026-01-09" },
      { id: 3, startDate: "2026-01-12", endDate: "2026-01-13" },
    ];
    const d = [
      { sourcePhaseId: 1, targetPhaseId: 3 },
      { sourcePhaseId: 2, targetPhaseId: 3 },
    ];
    const r = previewPhaseMove(2, "2026-01-12", "2026-01-16", ps, [], d, cal);
    expect(r.phaseChanges.find((c) => c.phaseId === 3)).toMatchObject({ newStart: "2026-01-19" });
  });

  it("rejects unknown phases", () => {
    expect(() => previewPhaseMove(99, "2026-01-12", "2026-01-16", phases, allTasks, deps, cal)).toThrow(/Unknown phase/);
  });

  it("moves a phase earlier without pulling its dependents back", () => {
    const r = previewPhaseMove(2, "2026-01-08", "2026-01-14", phases, allTasks, deps.slice(1), cal);
    expect(r.phaseChanges).toEqual([
      { phaseId: 2, oldStart: "2026-01-12", oldEnd: "2026-01-16", newStart: "2026-01-08", newEnd: "2026-01-14", shiftDays: -2 },
    ]);
    expect(r.reminderChanges).toEqual([{ taskId: 20, oldReminder: "2026-01-14T15:30", newReminder: "2026-01-12T15:30" }]);
  });
});

describe("earliestPhaseStart", () => {
  const phases: SchedulablePhase[] = [
    { id: 1, startDate: "2026-01-05", endDate: "2026-01-09" },
    { id: 2, startDate: "2026-01-05", endDate: "2026-01-14" },
    { id: 3, startDate: "2026-01-19", endDate: "2026-01-20" },
    { id: 4, startDate: "2026-01-21", endDate: "2026-01-22" },
  ];

  it("is the day after the latest predecessor end", () => {
    const deps = [
      { sourcePhaseId: 1, targetPhaseId: 3 },
      { sourcePhaseId: 2, targetPhaseId: 3 },
    ];
    expect(earliestPhaseStart(3, phases, deps, cal)).toBe("2026-01-15");
  });

  it("is null without predecessors", () => {
    expect(earliestPhaseStart(1, phases, [{ sourcePhaseId: 3, targetPhaseId: 4 }], cal)).toBeNull();
  });

  it("allows a weekend start right after a Friday finish", () => {
    const fri = [{ id: 5, startDate: "2026-01-05", endDate: "2026-01-09" }, { id: 6, startDate: "2026-01-10", endDate: "2026-01-10" }];
    expect(earliestPhaseStart(6, fri, [{ sourcePhaseId: 5, targetPhaseId: 6 }], cal)).toBe("2026-01-10");
  });
});

describe("shiftDependentPhases", () => {
  const phases: SchedulablePhase[] = [
    { id: 1, startDate: "2026-01-05", endDate: "2026-01-16" },
    { id: 2, startDate: "2026-01-05", endDate: "2026-01-09" },
    { id: 3, startDate: "2026-01-12", endDate: "2026-01-14" },
    { id: 4, startDate: "2026-01-15", endDate: "2026-01-15" },
  ];
  const tasks: SchedulableTask[] = [
    { id: 30, phaseId: 3, reminderAt: "2026-01-14T09:00" },
    { id: 40, phaseId: 4, reminderAt: "2026-01-15T10:15" },
  ];
  const deps = [
    { sourcePhaseId: 1, targetPhaseId: 3 },
    { sourcePhaseId: 2, targetPhaseId: 3 },
    { sourcePhaseId: 3, targetPhaseId: 4 },
  ];

  it("pushes everything downstream of the changed phases, once per phase, carrying reminders", () => {
    const r = shiftDependentPhases([2, 1], phases, tasks, deps, cal);
    expect(r.phaseChanges).toEqual([
      { phaseId: 3, oldStart: "2026-01-12", oldEnd: "2026-01-14", newStart: "2026-01-19", newEnd: "2026-01-21", shiftDays: 5 },
      { phaseId: 4, oldStart: "2026-01-15", oldEnd: "2026-01-15", newStart: "2026-01-22", newEnd: "2026-01-22", shiftDays: 5 },
    ]);
    expect(r.reminderChanges.map((t) => [t.taskId, t.newReminder])).toEqual([
      [30, "2026-01-21T09:00"],
      [40, "2026-01-22T10:15"],
    ]);
  });

  it("leaves a Saturday phase after a Friday one alone when they are linked", () => {
    const event: SchedulablePhase[] = [
      { id: 1, startDate: "2026-01-05", endDate: "2026-01-09" },
      { id: 2, startDate: "2026-01-10", endDate: "2026-01-10" },
    ];
    expect(shiftDependentPhases([1], event, [], [{ sourcePhaseId: 1, targetPhaseId: 2 }], cal)).toEqual({
      phaseChanges: [],
      reminderChanges: [],
    });
  });

  it("changes nothing when the schedule already holds", () => {
    const settled = phases.map((p) => (p.id === 1 ? { ...p, endDate: "2026-01-09" } : p));
    expect(shiftDependentPhases([1, 2], settled, tasks, deps, cal)).toEqual({ phaseChanges: [], reminderChanges: [] });
  });
});

describe("phase schemas", () => {
  it("create accepts optional dates, and rejects an end before the start", () => {
    expect(phaseCreateSchema.parse({ name: " Design " })).toEqual({ name: "Design", description: "" });
    expect(phaseCreateSchema.parse({ name: "D", startDate: "2026-02-01", endDate: "2026-02-10" })).toMatchObject({
      startDate: "2026-02-01",
      endDate: "2026-02-10",
    });
    expect(phaseCreateSchema.safeParse({ name: "D", startDate: "2026-02-10", endDate: "2026-02-01" }).success).toBe(false);
  });

  it("update takes a name and description only", () => {
    expect(phaseUpdateSchema.safeParse({ name: "Design" }).success).toBe(true);
    expect(phaseUpdateSchema.safeParse({ endDate: "2026-02-01" }).success).toBe(false);
  });

  it("move takes a start and/or end date, at least one, not inverted", () => {
    expect(phaseMoveSchema.parse({ endDate: "2026-03-01" })).toEqual({ endDate: "2026-03-01" });
    expect(phaseMoveSchema.safeParse({}).success).toBe(false);
    expect(phaseMoveSchema.safeParse({ startDate: "2026-03-02", endDate: "2026-03-01" }).success).toBe(false);
    expect(phaseMoveSchema.safeParse({ startDate: "2026-03-01", name: "x" }).success).toBe(false);
  });
});

describe("task schemas", () => {
  const base = { phaseId: 1, title: "Write spec" };

  it("default to todo, with no priority or quadrant", () => {
    const t = taskCreateSchema.parse(base);
    expect(t).toMatchObject({ status: "todo" });
    expect(t).not.toHaveProperty("priority");
    expect(t).not.toHaveProperty("quadrant");
  });

  it("reject start and due dates", () => {
    expect(taskCreateSchema.safeParse({ ...base, startDate: "2026-01-05" }).success).toBe(false);
    expect(taskCreateSchema.safeParse({ ...base, dueDate: "2026-01-09" }).success).toBe(false);
    expect(taskUpdateSchema.safeParse({ dueDate: "2026-01-05" }).success).toBe(false);
    expect(taskUpdateSchema.safeParse({ startDate: "2026-01-05" }).success).toBe(false);
  });

  it("accept a reminder as a local date and time, or null to clear it", () => {
    expect(taskCreateSchema.parse({ ...base, reminderAt: "2026-01-09T09:00" }).reminderAt).toBe("2026-01-09T09:00");
    expect(taskUpdateSchema.parse({ reminderAt: null })).toEqual({ reminderAt: null });
    expect(taskUpdateSchema.safeParse({ reminderAt: "2026-01-09" }).success).toBe(false);
    expect(taskUpdateSchema.safeParse({ reminderAt: "2026-01-09T25:00" }).success).toBe(false);
    expect(taskUpdateSchema.safeParse({ reminderAt: "2026-02-30T09:00" }).success).toBe(false);
  });

  it("reject unknown fields, including the removed quadrant", () => {
    expect(taskCreateSchema.safeParse({ ...base, quadrant: "urgent" }).success).toBe(false);
  });
});

describe("previewPhaseSchedule", () => {
  const phases: SchedulablePhase[] = [
    { id: 1, startDate: "2026-01-05", endDate: "2026-01-09" },
    { id: 2, startDate: "2026-01-12", endDate: "2026-01-16" },
    { id: 3, startDate: "2026-01-19", endDate: "2026-01-23" },
  ];
  const allTasks: SchedulableTask[] = [
    { id: 10, phaseId: 1, reminderAt: "2026-01-09T09:00" },
    { id: 20, phaseId: 2, reminderAt: "2026-01-14T15:30" },
    { id: 30, phaseId: 3, reminderAt: "2026-01-22T09:00" },
  ];
  const chain = [
    { sourcePhaseId: 1, targetPhaseId: 2 },
    { sourcePhaseId: 2, targetPhaseId: 3 },
  ];

  it("applies edits as given, edited phases first, with reminders moving by their start", () => {
    const r = previewPhaseSchedule(
      [
        { id: 3, startDate: "2026-01-21", endDate: "2026-01-30" },
        { id: 1, startDate: "2026-01-06", endDate: "2026-01-09" },
      ],
      phases,
      allTasks,
      [],
      cal,
    );
    expect(r.phaseChanges.map((c) => [c.phaseId, c.newStart, c.newEnd, c.shiftDays])).toEqual([
      [3, "2026-01-21", "2026-01-30", 2],
      [1, "2026-01-06", "2026-01-09", 1],
    ]);
    expect(r.reminderChanges).toEqual([
      { taskId: 30, oldReminder: "2026-01-22T09:00", newReminder: "2026-01-26T09:00" },
      { taskId: 10, oldReminder: "2026-01-09T09:00", newReminder: "2026-01-12T09:00" },
    ]);
    expect(r.blocked).toEqual([]);
  });

  it("drops edits that change nothing", () => {
    const r = previewPhaseSchedule([{ id: 2, startDate: "2026-01-12", endDate: "2026-01-16" }], phases, allTasks, chain, cal);
    expect(r.phaseChanges).toEqual([]);
    expect(r.reminderChanges).toEqual([]);
  });

  it("pushes only unedited dependents, listed after the edited phases, with their reminders", () => {
    const r = previewPhaseSchedule([{ id: 1, startDate: "2026-01-05", endDate: "2026-01-14" }], phases, allTasks, chain, cal);
    expect(r.phaseChanges.map((c) => [c.phaseId, c.newStart, c.newEnd])).toEqual([
      [1, "2026-01-05", "2026-01-14"],
      [2, "2026-01-15", "2026-01-21"],
      [3, "2026-01-22", "2026-01-28"],
    ]);
    expect(r.reminderChanges.map((c) => c.taskId)).toEqual([20, 30]);
    expect(r.blocked).toEqual([]);
  });

  it("reports an edited phase that breaks a dependency among the edits, with its earliest start", () => {
    const r = previewPhaseSchedule(
      [
        { id: 1, startDate: "2026-01-05", endDate: "2026-01-14" },
        { id: 2, startDate: "2026-01-12", endDate: "2026-01-15" },
      ],
      phases,
      allTasks,
      chain,
      cal,
    );
    expect(r.blocked).toEqual([{ phaseId: 2, earliestStart: "2026-01-15" }]);
  });

  it("never pulls dependents earlier", () => {
    const r = previewPhaseSchedule([{ id: 1, startDate: "2026-01-05", endDate: "2026-01-07" }], phases, allTasks, chain, cal);
    expect(r.phaseChanges.map((c) => c.phaseId)).toEqual([1]);
  });

  it("rejects unknown phases", () => {
    expect(() => previewPhaseSchedule([{ id: 9, startDate: "2026-01-05", endDate: "2026-01-07" }], phases, allTasks, [], cal)).toThrow();
  });

  it("the schedule body needs full, ordered, unique phase dates", () => {
    const ok = { id: 1, startDate: "2026-01-05", endDate: "2026-01-07" };
    const project = { startDate: "2026-01-05", predictedEndDate: "2026-01-30" };
    expect(phaseScheduleSchema.safeParse({ phases: [ok] }).success).toBe(true);
    expect(phaseScheduleSchema.safeParse({ phases: [] }).success).toBe(false);
    expect(phaseScheduleSchema.safeParse({ phases: [{ id: 1, startDate: "2026-01-05" }] }).success).toBe(false);
    expect(phaseScheduleSchema.safeParse({ phases: [{ ...ok, endDate: "2026-01-04" }] }).success).toBe(false);
    expect(phaseScheduleSchema.safeParse({ phases: [ok, ok] }).success).toBe(false);
    expect(phaseScheduleSchema.safeParse({ phases: [{ ...ok, name: "x" }] }).success).toBe(false);
    // The project's own dates may come with the phases, or on their own.
    expect(phaseScheduleSchema.safeParse({ phases: [ok], project }).success).toBe(true);
    expect(phaseScheduleSchema.safeParse({ phases: [], project }).success).toBe(true);
    expect(phaseScheduleSchema.safeParse({ phases: [], project: { ...project, predictedEndDate: "2026-01-04" } }).success).toBe(false);
    expect(phaseScheduleSchema.safeParse({ phases: [], project: { ...project, extra: true } }).success).toBe(false);
    expect(phaseScheduleSchema.safeParse({ phases: [], extra: true }).success).toBe(false);
  });
});

describe("incompleteUpstream (whole-chain blocking)", () => {
  const dep = (s: number, t: number) => ({ sourcePhaseId: s, targetPhaseId: t });
  const done = (...ids: number[]) => new Map([1, 2, 3, 4].map((id) => [id, ids.includes(id)]));
  it("lists direct predecessors before indirect ones, each once", () => {
    // 1 -> 2 -> 4 and 1 -> 3 -> 4 (a diamond): 1 is reached twice but listed once, after 2 and 3.
    const deps = [dep(1, 2), dep(2, 4), dep(1, 3), dep(3, 4)];
    expect(incompleteUpstream(4, deps, done())).toEqual([
      { phaseId: 2, direct: true },
      { phaseId: 3, direct: true },
      { phaseId: 1, direct: false },
    ]);
  });
  it("passes through complete phases to the open ones behind them", () => {
    expect(incompleteUpstream(3, [dep(1, 2), dep(2, 3)], done(2))).toEqual([{ phaseId: 1, direct: false }]);
    expect(incompleteUpstream(3, [dep(1, 2), dep(2, 3)], done(1, 2))).toEqual([]);
  });
});
