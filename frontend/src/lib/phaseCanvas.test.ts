import { defaultCalendar, type PhaseDTO, type PhaseListDTO, type TaskDTO } from "@powerscape/shared";
import { describe, expect, it } from "vitest";
import {
  countEntries,
  progressEntries,
  defaultOwnerId,
  forCard,
  isCardScoped,
  setCardStatus,
  statusFor,
  defaultTaskDates,
  previousTaskDue,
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
  subtasksByParent,
  tasksByPhase,
  withDerived,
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
    parentId: null,
    linkGroupId: null,
    subtaskHolderId: id,
    linkedTaskIds: [],
    cardStatuses: [],
    orderIndex,
    ownerId: 1,
    tagIds: [],
    title: `Task ${id}`,
    description: "",
    status: "todo",
    startDate: "2026-11-02",
    dueDate: "2026-11-06",
    quadrant: "backlog",
    quadrantSetAt: "",
    dueStatus: null,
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
    expect(defaultTaskDates({ startDate: "2026-11-02", endDate: "2026-11-13" }, null, "2026-10-28", cal)).toEqual({
      startDate: "2026-11-02",
      dueDate: "2026-11-13",
    });
    // Running phase: start today.
    expect(defaultTaskDates({ startDate: "2026-10-01", endDate: "2026-11-13" }, null, "2026-10-28", cal)).toEqual({
      startDate: "2026-10-28",
      dueDate: "2026-11-13",
    });
    // Empty phase starting on a Saturday: next working day, due a working week later.
    expect(defaultTaskDates({ startDate: "2026-10-31", endDate: null }, null, "2026-10-28", cal)).toEqual({
      startDate: "2026-11-02",
      dueDate: "2026-11-06",
    });
    // Phase already over: start today, a working week.
    expect(defaultTaskDates({ startDate: "2026-09-01", endDate: "2026-09-30" }, null, "2026-10-28", cal)).toEqual({
      startDate: "2026-10-28",
      dueDate: "2026-11-03",
    });
  });

  it("starts a new task a working day after the previous one is due, across phases", () => {
    const cal = defaultCalendar;
    const phases = [
      { id: 1, orderIndex: 0 },
      { id: 2, orderIndex: 1 },
    ];
    const tasks = [
      { phaseId: 1, dueDate: "2026-10-30" },
      { phaseId: 1, dueDate: "2026-10-29" },
    ];
    // Phase 2 is empty, so it follows the last task of phase 1 (Fri 30 Oct -> Mon 2 Nov).
    expect(previousTaskDue(phases, tasks, 2)).toBe("2026-10-30");
    expect(defaultTaskDates({ startDate: "2026-10-30", endDate: null }, "2026-10-30", "2026-10-28", cal)).toEqual({
      startDate: "2026-11-02",
      dueDate: "2026-11-06",
    });
    expect(previousTaskDue(phases, [], 2)).toBeNull();
    expect(previousTaskDue(phases, [{ phaseId: 2, dueDate: "2026-11-09" }, ...tasks], 2)).toBe("2026-11-09");
  });

  it("offers members and subscribers as owners, defaulting to me", () => {
    const options = ownerOptions(
      [
        { userId: 2, role: "editor", isOwner: false, displayName: "Zed", email: "" },
        { userId: 1, role: "admin", isOwner: true, displayName: "Amy", email: "" },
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

  it("keeps sub-tasks under their parent: out of the phase's checklist, in its progress, and moved and removed with it", () => {
    const l: PhaseListDTO = {
      ...list(),
      tasks: [task(10, 1, 0), task(11, 1, 1), task(12, 1, 0, { parentId: 10, status: "done" }), task(13, 1, 1, { parentId: 10 })],
    };
    expect(tasksByPhase(l.phases, l.tasks).get(1)!.map((t) => t.id)).toEqual([10, 11]);
    expect([...subtasksByParent(l.tasks)].map(([id, ts]) => [id, ts.map((t) => t.id)])).toEqual([[10, [12, 13]]]);
    expect(withDerived(l).phases.find((p) => p.id === 1)!.progress).toMatchObject({ done: 1, total: 4 });

    const moved = moveTaskInList(l, 10, 2, 0);
    expect(moved.tasks.filter((t) => t.parentId === 10).map((t) => t.phaseId)).toEqual([2, 2]);
    expect(removeTask(l, 10).tasks.map((t) => t.id)).toEqual([11]);
  });

  it("counts open tasks per quadrant", () => {
    expect(
      quadrantCounts([
        task(1, 1, 0, { quadrant: "do", status: "todo" }),
        task(2, 1, 1, { quadrant: "do", status: "done" }),
        task(3, 1, 2, { quadrant: "delegate", status: "in_progress" }),
      ]),
    ).toEqual({ do: 1, backlog: 0, delegate: 1, eliminate: 0 });
  });

  it("hands a deleted holder's shared sub-tasks to the surviving card and dissolves the group", () => {
    const l: PhaseListDTO = {
      ...list(),
      tasks: [
        task(10, 1, 0, { linkGroupId: 1, subtaskHolderId: 10, linkedTaskIds: [11] }),
        task(11, 2, 0, { linkGroupId: 1, subtaskHolderId: 10, linkedTaskIds: [10] }),
        task(12, 1, 0, { parentId: 10 }),
      ],
    };
    const next = removeTask(l, 10);
    expect(next.tasks.map((t) => [t.id, t.parentId])).toEqual([[11, null], [12, 11]]);
    expect(next.tasks[0]).toMatchObject({ linkGroupId: null, linkedTaskIds: [], subtaskHolderId: 11 });
    // A non-holder going away leaves the sub-tasks under the holder.
    expect(removeTask(l, 11).tasks.map((t) => t.id)).toEqual([10, 12]);
  });

  it("lays phases out on the ruler, stacking overlaps into lanes and skipping phases without tasks", () => {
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

  describe("per-card sub-task status on linked cards", () => {
    const entries = (a: "todo" | "done", b: "todo" | "done") => [
      { taskId: 10, status: a, completedAt: a === "done" ? "t" : null },
      { taskId: 11, status: b, completedAt: b === "done" ? "t" : null },
    ];
    const shared = (a: "todo" | "done", b: "todo" | "done") =>
      task(12, 1, 0, { parentId: 10, status: a, cardStatuses: entries(a, b) });
    const linked = (a: "todo" | "done", b: "todo" | "done"): PhaseListDTO => ({
      ...list(),
      tasks: [
        task(10, 1, 0, { linkGroupId: 1, subtaskHolderId: 10, linkedTaskIds: [11] }),
        task(11, 2, 0, { linkGroupId: 1, subtaskHolderId: 10, linkedTaskIds: [10] }),
        shared(a, b),
      ],
    });

    it("reads the card's own status, else the row's", () => {
      const sub = shared("todo", "done");
      expect(statusFor(sub, 10)).toBe("todo");
      expect(statusFor(sub, 11)).toBe("done");
      expect(statusFor(sub, 99)).toBe("todo");
      expect(statusFor(task(5, 1, 0, { status: "done" }), 10)).toBe("done");
      expect(forCard(sub, 11)).toMatchObject({ status: "done", completedAt: "t" });
      expect(isCardScoped(sub)).toBe(true);
      expect(isCardScoped(task(5, 1, 0))).toBe(false);
    });

    it("counts a shared sub-task once per card, each with its own status", () => {
      expect(countEntries([shared("todo", "done"), task(5, 1, 0, { status: "done" })])).toEqual({ done: 2, total: 3 });
      const derived = withDerived(linked("todo", "done"));
      expect(derived.progress).toMatchObject({ done: 1, total: 4 });
    });

    it("ticks only the named card's entry; the holder's entry is the row's own status", () => {
      const other = setCardStatus(linked("todo", "todo"), 12, 11, "done", "now");
      const sub = other.tasks.find((t) => t.id === 12)!;
      expect(sub.status).toBe("todo");
      expect(sub.cardStatuses).toEqual([
        { taskId: 10, status: "todo", completedAt: null },
        { taskId: 11, status: "done", completedAt: "now" },
      ]);
      const holder = setCardStatus(linked("todo", "todo"), 12, 10, "done", "now").tasks.find((t) => t.id === 12)!;
      expect(holder).toMatchObject({ status: "done", completedAt: "now" });
      expect(holder.cardStatuses[1]!.status).toBe("todo");
    });

    it("counts open sub-tasks per card in the dock", () => {
      expect(quadrantCounts([shared("todo", "done")])).toEqual({ do: 0, backlog: 1, delegate: 0, eliminate: 0 });
    });

    describe("a linked card's sub-task entries count in the card's own phase", () => {
      const sub = (id: number, a: "todo" | "done", b: "todo" | "done") =>
        task(id, 1, id, { parentId: 10, status: a, cardStatuses: entries(a, b) });
      const two = (dupPhase: number): PhaseListDTO => ({
        ...list(),
        tasks: [
          task(10, 1, 0, { linkGroupId: 1, subtaskHolderId: 10, linkedTaskIds: [11] }),
          task(11, dupPhase, 0, { linkGroupId: 1, subtaskHolderId: 10, linkedTaskIds: [10] }),
          sub(12, "done", "todo"),
          sub(13, "todo", "done"),
          sub(14, "todo", "todo"),
        ],
      });
      const phaseOf = (l: PhaseListDTO, id: number) => l.phases.find((p) => p.id === id)!.progress;

      it("same phase: the card and its three sub-tasks count twice (1 + 3 each)", () => {
        const l = withDerived(two(1));
        expect(phaseOf(l, 1)).toMatchObject({ done: 2, total: 8 });
        expect(phaseOf(l, 2)).toMatchObject({ done: 0, total: 0 });
        expect(l.progress).toMatchObject({ done: 2, total: 8 });
      });

      it("another phase: the duplicate's sub-task entries count there with its own statuses", () => {
        const l = withDerived(two(2));
        expect(phaseOf(l, 1)).toMatchObject({ done: 1, total: 4 });
        expect(phaseOf(l, 2)).toMatchObject({ done: 1, total: 4 });
        expect(l.progress).toMatchObject({ done: 2, total: 8 });
        expect(countEntries(l.tasks, 2)).toEqual({ done: 1, total: 4 });
      });

      it("moving the duplicate shifts its entries between phases both ways", () => {
        const moved = moveTaskInList(two(1), 11, 2, 0);
        expect(phaseOf(moved, 1)).toMatchObject({ done: 1, total: 4 });
        expect(phaseOf(moved, 2)).toMatchObject({ done: 1, total: 4 });
        const back = moveTaskInList(moved, 11, 1, 0);
        expect(phaseOf(back, 1)).toMatchObject({ done: 2, total: 8 });
        expect(phaseOf(back, 2).total).toBe(0);
      });

      it("attributes entries to the card's phase and quadrant", () => {
        const l = two(2);
        l.tasks[1] = { ...l.tasks[1]!, quadrant: "delegate" };
        const es = progressEntries(l.tasks).filter((e) => e.phaseId === 2);
        expect(es).toHaveLength(4);
        expect(es.filter((e) => e.quadrant === "delegate")).toHaveLength(4);
        expect(quadrantCounts(l.tasks).delegate).toBe(3);
      });
    });

    it("hands the sub-tasks to the survivor with its own status when the holder is deleted", () => {
      const next = removeTask(linked("todo", "done"), 10);
      const sub = next.tasks.find((t) => t.id === 12)!;
      expect(sub).toMatchObject({ parentId: 11, status: "done", cardStatuses: [] });
    });
  });
});
