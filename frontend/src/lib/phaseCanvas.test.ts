import { defaultCalendar, type PhaseDTO, type PhaseListDTO, type TaskDTO } from "@powerscape/shared";
import { describe, expect, it } from "vitest";
import {
  datesForPhaseMove,
  defaultOwnerId,
  defaultPhaseStart,
  defaultTaskDates,
  insertionIndex,
  moveIdBy,
  moveIdTo,
  moveTaskInList,
  ownerOptions,
  patchTask,
  progressLabel,
  quadrantCounts,
  removeTask,
  reorderPhasesInList,
  rulerLayout,
  rulerMonths,
  rulerOffset,
  tasksByPhase,
  toggledStatus,
} from "./phaseCanvas";

function phase(id: number, overrides: Partial<PhaseDTO> = {}): PhaseDTO {
  return {
    id,
    projectId: 1,
    name: `Phase ${id}`,
    description: "",
    orderIndex: id - 1,
    startDate: "2026-11-02",
    endDate: null,
    unblockedAt: null,
    progress: { done: 0, total: 0, percent: null },
    isBlocked: false,
    waitingOn: [],
    isBehind: false,
    createdAt: "",
    updatedAt: "",
    ...overrides,
  };
}

function task(id: number, phaseId: number, orderIndex: number, overrides: Partial<TaskDTO> = {}): TaskDTO {
  return {
    id,
    projectId: 1,
    phaseId,
    orderIndex,
    ownerId: 1,
    title: `Task ${id}`,
    description: "",
    status: "todo",
    startDate: "2026-11-02",
    dueDate: "2026-11-06",
    quadrant: "schedule",
    quadrantSetAt: "",
    slaStartedAt: null,
    slaDueDate: null,
    slaStatus: "on_track",
    slaMet: null,
    effectiveDeadline: "2026-11-06",
    completedAt: null,
    createdAt: "",
    updatedAt: "",
    ...overrides,
  };
}

function list(): PhaseListDTO {
  return {
    phases: [phase(1), phase(2)],
    dependencies: [],
    tasks: [
      task(11, 1, 1, { dueDate: "2026-11-10" }),
      task(10, 1, 0),
      task(12, 1, 2, { status: "done" }),
      task(20, 2, 0, { dueDate: "2026-11-20" }),
    ],
    progress: { done: 1, total: 4, percent: 25 },
  };
}

const order = (l: PhaseListDTO, phaseId: number) => tasksByPhase(l.phases, l.tasks).get(phaseId)!.map((t) => t.id);

describe("phase canvas logic", () => {
  it("groups tasks under every phase in checklist order", () => {
    const groups = tasksByPhase([phase(1), phase(2), phase(3)], list().tasks);
    expect(groups.get(1)!.map((t) => t.id)).toEqual([10, 11, 12]);
    expect(groups.get(2)!.map((t) => t.id)).toEqual([20]);
    expect(groups.get(3)).toEqual([]);
  });

  it("ticking a task updates phase and project progress", () => {
    const next = patchTask(list(), 10, { status: "done" });
    expect(next.phases[0]!.progress).toEqual({ done: 2, total: 3, percent: 67 });
    expect(next.progress).toEqual({ done: 2, total: 4, percent: 50 });
    expect(next.phases[0]!.endDate).toBe("2026-11-10");
  });

  it("moves a task between phases, renumbering both and recomputing derived ends", () => {
    const next = moveTaskInList(list(), 11, 2, 0);
    expect(order(next, 1)).toEqual([10, 12]);
    expect(order(next, 2)).toEqual([11, 20]);
    expect(next.tasks.find((t) => t.id === 12)!.orderIndex).toBe(1);
    expect(next.phases[0]!.endDate).toBe("2026-11-06");
    expect(next.phases[1]!.progress.total).toBe(2);
  });

  it("reorders within a phase using the API's index among the other tasks", () => {
    expect(order(moveTaskInList(list(), 10, 1, 2), 1)).toEqual([11, 12, 10]);
    expect(order(moveTaskInList(list(), 12, 1, 0), 1)).toEqual([12, 10, 11]);
    expect(order(moveTaskInList(list(), 10, 1, 99), 1)).toEqual([11, 12, 10]);
  });

  it("removing the only task empties a phase: no end, no percentage", () => {
    const next = removeTask(list(), 20);
    expect(next.phases[1]!.endDate).toBeNull();
    expect(next.phases[1]!.progress.percent).toBeNull();
  });

  it("reorders phases", () => {
    expect(reorderPhasesInList(list(), [2, 1]).phases.map((p) => [p.id, p.orderIndex])).toEqual([
      [2, 0],
      [1, 1],
    ]);
  });

  it("toggles between done and to do", () => {
    expect(toggledStatus("todo")).toBe("done");
    expect(toggledStatus("in_progress")).toBe("done");
    expect(toggledStatus("done")).toBe("todo");
  });

  it("finds the drop index from row midpoints", () => {
    expect(insertionIndex([10, 30, 50], 5)).toBe(0);
    expect(insertionIndex([10, 30, 50], 31)).toBe(2);
    expect(insertionIndex([10, 30, 50], 60)).toBe(3);
    expect(insertionIndex([], 60)).toBe(0);
  });

  it("moves ids for phase reordering", () => {
    expect(moveIdTo([1, 2, 3], 1, 2)).toEqual([2, 3, 1]);
    expect(moveIdTo([1, 2, 3], 4, 0)).toEqual([1, 2, 3]);
    expect(moveIdBy([1, 2, 3], 2, -1)).toEqual([2, 1, 3]);
    expect(moveIdBy([1, 2, 3], 3, 1)).toBeNull();
    expect(moveIdBy([1, 2, 3], 1, -1)).toBeNull();
  });

  it("labels progress, with 'No tasks' for an empty phase", () => {
    expect(progressLabel({ done: 5, total: 7, percent: 71 })).toBe("5 / 7 · 71%");
    expect(progressLabel({ done: 0, total: 0, percent: null })).toBe("No tasks");
  });

  it("defaults new task dates within the phase", () => {
    const cal = defaultCalendar;
    // Phase not started yet: start on the phase start, due at its end.
    expect(defaultTaskDates({ startDate: "2026-11-02", endDate: "2026-11-13" }, "2026-10-28", cal)).toEqual({
      startDate: "2026-11-02",
      dueDate: "2026-11-13",
    });
    // Running phase: start today.
    expect(defaultTaskDates({ startDate: "2026-10-01", endDate: "2026-11-13" }, "2026-10-28", cal)).toEqual({
      startDate: "2026-10-28",
      dueDate: "2026-11-13",
    });
    // Empty phase starting on a Saturday: next working day, due a working week later.
    expect(defaultTaskDates({ startDate: "2026-10-31", endDate: null }, "2026-10-28", cal)).toEqual({
      startDate: "2026-11-02",
      dueDate: "2026-11-06",
    });
    // Phase already over: start today, a working week.
    expect(defaultTaskDates({ startDate: "2026-09-01", endDate: "2026-09-30" }, "2026-10-28", cal)).toEqual({
      startDate: "2026-10-28",
      dueDate: "2026-11-03",
    });
  });

  it("carries a task's dates into a later phase, keeping its working-day length", () => {
    const cal = defaultCalendar;
    // Mon 9 → Thu 12 Nov is 3 working days; the phase starts Mon 16 Nov.
    expect(datesForPhaseMove({ startDate: "2026-11-09", dueDate: "2026-11-12" }, { startDate: "2026-11-16" }, cal)).toEqual({
      startDate: "2026-11-16",
      dueDate: "2026-11-19",
    });
    // Already fits (moving to an earlier phase): unchanged.
    expect(datesForPhaseMove({ startDate: "2026-11-20", dueDate: "2026-11-24" }, { startDate: "2026-11-16" }, cal)).toBeNull();
  });

  it("defaults a new phase to start after the last one", () => {
    const cal = defaultCalendar;
    expect(defaultPhaseStart([], "2026-11-02", cal)).toBe("2026-11-02");
    expect(
      defaultPhaseStart(
        [
          { orderIndex: 1, startDate: "2026-11-09", endDate: "2026-11-13" },
          { orderIndex: 0, startDate: "2026-11-02", endDate: "2026-11-20" },
        ],
        "2026-11-02",
        cal,
      ),
    ).toBe("2026-11-16");
    // Empty last phase ends on its start.
    expect(defaultPhaseStart([{ orderIndex: 0, startDate: "2026-11-02", endDate: null }], "2026-11-02", cal)).toBe(
      "2026-11-03",
    );
  });

  it("offers members and stakeholders as owners, defaulting to me", () => {
    const options = ownerOptions(
      [
        { userId: 2, role: "editor", displayName: "Zed", email: "" },
        { userId: 1, role: "admin", displayName: "Amy", email: "" },
      ],
      [
        { id: 1, projectId: 1, userId: 3, role: "reviewer", displayName: "Bob", email: "" },
        { id: 2, projectId: 1, userId: 2, role: "notify", displayName: "Zed", email: "" },
      ],
    );
    expect(options).toEqual([
      { id: 1, name: "Amy" },
      { id: 3, name: "Bob" },
      { id: 2, name: "Zed" },
    ]);
    expect(defaultOwnerId(options, 3, 1)).toBe(3);
    expect(defaultOwnerId(options, 9, 1)).toBe(1);
  });

  it("counts open tasks per quadrant", () => {
    expect(
      quadrantCounts([
        { quadrant: "do", status: "todo" },
        { quadrant: "do", status: "done" },
        { quadrant: "delegate", status: "in_progress" },
      ]),
    ).toEqual({ do: 1, schedule: 0, delegate: 1, eliminate: 0 });
  });

  it("lays phases out on the ruler, stacking overlaps into lanes", () => {
    const layout = rulerLayout(
      [
        { id: 1, startDate: "2026-11-01", endDate: "2026-11-10" },
        { id: 2, startDate: "2026-11-05", endDate: "2026-11-20" },
        { id: 3, startDate: "2026-11-11", endDate: null },
      ],
      "2026-11-01",
      "2026-11-20",
    );
    expect(layout.lanes).toBe(2);
    expect(layout.bars).toEqual([
      { phaseId: 1, lane: 0, left: 0, width: 50 },
      { phaseId: 2, lane: 1, left: 20, width: 80 },
      { phaseId: 3, lane: 0, left: 50, width: 5 },
    ]);
  });

  it("widens the ruler to phases that run past the project", () => {
    const layout = rulerLayout([{ id: 1, startDate: "2026-11-01", endDate: "2026-11-30" }], "2026-11-01", "2026-11-10");
    expect(layout.end).toBe("2026-11-30");
    expect(layout.bars[0]!.width).toBe(100);
  });

  it("places month ticks and today on the ruler", () => {
    expect(rulerMonths("2026-11-15", "2027-01-20")).toEqual([
      { date: "2026-12-01", left: (16 / 67) * 100 },
      { date: "2027-01-01", left: (47 / 67) * 100 },
    ]);
    expect(rulerMonths("2026-11-01", "2026-11-30")).toEqual([]);
    expect(rulerOffset({ start: "2026-11-01", end: "2026-11-10" }, "2026-11-01")).toBe(5);
    expect(rulerOffset({ start: "2026-11-01", end: "2026-11-10" }, "2026-12-01")).toBeNull();
  });
});
