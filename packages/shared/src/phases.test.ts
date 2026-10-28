import { describe, expect, it } from "vitest";
import { createWorkingCalendar } from "./calendar.js";
import {
  derivePhaseEnd,
  effectivePhaseEnd,
  isPhaseBehind,
  isPhaseComplete,
  phaseProgress,
  previewPhaseMove,
  progressOf,
  projectProgress,
  type SchedulablePhase,
  type SchedulableTask,
  type TaskStatus,
} from "./phases.js";
import { phaseCreateSchema, phaseMoveSchema, phaseUpdateSchema, taskCreateSchema, taskUpdateSchema } from "./schemas.js";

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

describe("phase end", () => {
  it("is the latest task due date", () => {
    expect(derivePhaseEnd(["2026-01-09", "2026-01-20", "2026-01-12"])).toBe("2026-01-20");
  });

  it("follows adds, moves and deletes of the last task", () => {
    const due = ["2026-01-09", "2026-01-12"];
    expect(derivePhaseEnd([...due, "2026-01-30"])).toBe("2026-01-30"); // add past the end
    expect(derivePhaseEnd(["2026-01-09", "2026-01-14"])).toBe("2026-01-14"); // move the last task
    expect(derivePhaseEnd(due.slice(0, 1))).toBe("2026-01-09"); // delete the last task
  });

  it("is null for an empty phase and counts as the start date for scheduling", () => {
    expect(derivePhaseEnd([])).toBeNull();
    expect(effectivePhaseEnd("2026-01-05", null)).toBe("2026-01-05");
    expect(effectivePhaseEnd("2026-01-05", "2026-01-16")).toBe("2026-01-16");
  });
});

describe("isPhaseBehind", () => {
  const phase = { startDate: "2026-01-05", endDate: "2026-01-16" }; // 9 working days

  it("is behind when less is done than the elapsed share", () => {
    expect(isPhaseBehind(phase, progressOf(1, 10), "2026-01-14", cal)).toBe(true);
    expect(isPhaseBehind(phase, progressOf(8, 10), "2026-01-14", cal)).toBe(false);
  });

  it("is behind once past the end with open tasks, and never when empty or not started", () => {
    expect(isPhaseBehind(phase, progressOf(9, 10), "2026-01-20", cal)).toBe(true);
    expect(isPhaseBehind(phase, progressOf(10, 10), "2026-01-20", cal)).toBe(false);
    expect(isPhaseBehind({ ...phase, endDate: null }, progressOf(0, 0), "2026-01-20", cal)).toBe(false);
    expect(isPhaseBehind(phase, progressOf(0, 10), "2026-01-05", cal)).toBe(false);
  });
});

describe("previewPhaseMove", () => {
  const phases: SchedulablePhase[] = [
    { id: 1, startDate: "2026-01-05", endDate: "2026-01-09" },
    { id: 2, startDate: "2026-01-12", endDate: "2026-01-16" },
    { id: 3, startDate: "2026-01-19", endDate: null },
  ];
  const allTasks: SchedulableTask[] = [
    { id: 10, phaseId: 1, startDate: "2026-01-05", dueDate: "2026-01-09" },
    { id: 20, phaseId: 2, startDate: "2026-01-12", dueDate: "2026-01-14" },
    { id: 21, phaseId: 2, startDate: "2026-01-13", dueDate: "2026-01-16" },
  ];
  const deps = [
    { sourcePhaseId: 1, targetPhaseId: 2 },
    { sourcePhaseId: 2, targetPhaseId: 3 },
  ];

  it("moves a phase and its tasks by the same working days", () => {
    const r = previewPhaseMove(1, "2026-01-07", phases, allTasks, [], cal);
    expect(r.phaseChanges).toEqual([
      { phaseId: 1, oldStart: "2026-01-05", oldEnd: "2026-01-09", newStart: "2026-01-07", newEnd: "2026-01-13", shiftDays: 2 },
    ]);
    expect(r.taskChanges).toEqual([
      { taskId: 10, oldStart: "2026-01-05", oldDue: "2026-01-09", newStart: "2026-01-07", newDue: "2026-01-13" },
    ]);
  });

  it("pushes dependents through finish -> start, carrying their tasks", () => {
    const r = previewPhaseMove(1, "2026-01-12", phases, allTasks, deps, cal);
    expect(r.phaseChanges.map((c) => c.phaseId)).toEqual([1, 2, 3]);
    const p2 = r.phaseChanges[1]!;
    expect(p2).toMatchObject({ newStart: "2026-01-19", newEnd: "2026-01-23", shiftDays: 5 });
    expect(r.taskChanges.filter((t) => t.taskId >= 20).map((t) => t.newDue)).toEqual(["2026-01-21", "2026-01-23"]);
    // The empty successor is pushed by treating its end as its start.
    expect(r.phaseChanges[2]).toMatchObject({ phaseId: 3, oldEnd: null, newStart: "2026-01-26", newEnd: null });
  });

  it("does not move a dependent that already has room", () => {
    const gap: SchedulablePhase[] = [phases[0]!, { id: 2, startDate: "2026-01-19", endDate: "2026-01-23" }];
    const r = previewPhaseMove(1, "2026-01-06", gap, [], deps.slice(0, 1), cal);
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
    const r = previewPhaseMove(2, "2026-01-12", ps, [], d, cal);
    expect(r.phaseChanges.find((c) => c.phaseId === 3)).toMatchObject({ newStart: "2026-01-19" });
  });

  it("rejects unknown phases", () => {
    expect(() => previewPhaseMove(99, "2026-01-12", phases, allTasks, deps, cal)).toThrow(/Unknown phase/);
  });
});

describe("phase schemas", () => {
  it("never accept an end date", () => {
    expect(phaseCreateSchema.safeParse({ name: "Design", endDate: "2026-02-01" }).success).toBe(false);
    expect(phaseUpdateSchema.safeParse({ name: "Design", endDate: "2026-02-01" }).success).toBe(false);
    expect(phaseMoveSchema.safeParse({ startDate: "2026-02-01", endDate: "2026-03-01" }).success).toBe(false);
  });

  it("accept a name and optional start date", () => {
    expect(phaseCreateSchema.parse({ name: " Design " })).toEqual({ name: "Design", description: "" });
    expect(phaseCreateSchema.parse({ name: "Design", startDate: "2026-02-01" }).startDate).toBe("2026-02-01");
  });
});

describe("task schemas", () => {
  const base = { phaseId: 1, title: "Write spec", startDate: "2026-01-05", dueDate: "2026-01-09" };

  it("default to the Schedule quadrant and todo, with no priority", () => {
    const t = taskCreateSchema.parse(base);
    expect(t).toMatchObject({ quadrant: "schedule", status: "todo" });
    expect(t).not.toHaveProperty("priority");
  });

  it("reject a due date before the start date", () => {
    expect(taskCreateSchema.safeParse({ ...base, dueDate: "2026-01-02" }).success).toBe(false);
    expect(taskUpdateSchema.safeParse({ startDate: "2026-01-09", dueDate: "2026-01-05" }).success).toBe(false);
    expect(taskUpdateSchema.safeParse({ dueDate: "2026-01-05" }).success).toBe(true);
  });

  it("reject unknown quadrants", () => {
    expect(taskCreateSchema.safeParse({ ...base, quadrant: "urgent" }).success).toBe(false);
  });
});
