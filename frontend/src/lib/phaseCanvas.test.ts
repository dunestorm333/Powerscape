import type { PhaseDTO, PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { describe, expect, it } from "vitest";
import {
  cardsOf,
  datedPhases,
  defaultOwnerId,
  insertionIndex,
  moveIdBy,
  moveIdTo,
  moveTaskInList,
  ownerOptions,
  patchLinked,
  patchTask,
  progressLabel,
  quadrantCounts,
  removeTask,
  reorderPhasesInList,
  rulerLayout,
  rulerMonths,
  rulerOffset,
  subtasksByParent,
  taskIndexOfCard,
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
    endDate: "2026-11-13",
    unblockedAt: null,
    progress: { done: 0, total: 0, percent: null },
    isBlocked: false,
    waitingOn: [],
    waitingOnIds: [],
    waitingOnIndirectIds: [],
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
    linkedId: null,
    linkedWithId: null,
    orderIndex,
    ownerId: 1,
    tagIds: [],
    title: `Task ${id}`,
    description: "",
    status: "todo",
    reminderAt: null,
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
      task(11, 1, 1),
      task(10, 1, 0),
      task(12, 1, 2, { status: "done" }),
      task(20, 2, 0),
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
    expect(next.phases[0]!.endDate).toBe("2026-11-13");
  });

  it("moves a task between phases, renumbering both and recomputing progress", () => {
    const next = moveTaskInList(list(), 11, 2, 0);
    expect(order(next, 1)).toEqual([10, 12]);
    expect(order(next, 2)).toEqual([11, 20]);
    expect(next.tasks.find((t) => t.id === 12)!.orderIndex).toBe(1);
    expect(next.phases[0]!.endDate).toBe("2026-11-13");
    expect(next.phases[1]!.progress.total).toBe(2);
  });

  it("reorders within a phase using the API's index among the other tasks", () => {
    expect(order(moveTaskInList(list(), 10, 1, 2), 1)).toEqual([11, 12, 10]);
    expect(order(moveTaskInList(list(), 12, 1, 0), 1)).toEqual([12, 10, 11]);
    expect(order(moveTaskInList(list(), 10, 1, 99), 1)).toEqual([11, 12, 10]);
  });

  it("removing the only task empties a phase: no percentage, but it keeps its dates", () => {
    const next = removeTask(list(), 20);
    expect(next.phases[1]!.endDate).toBe("2026-11-13");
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

  it("lays phases out on the ruler, stacking overlaps into lanes and skipping phases without dates", () => {
    const layout = rulerLayout(
      [
        { id: 1, startDate: "2026-11-01", endDate: "2026-11-10" },
        { id: 2, startDate: "2026-11-05", endDate: "2026-11-20" },
        { id: 3, startDate: null, endDate: null },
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

  describe("linked sub-tasks cards", () => {
    // Task 10 (top) and 11 (bottom) are one card in phase 1, between tasks 9 and 12.
    const linkedList = (): PhaseListDTO => ({
      ...list(),
      tasks: [
        task(9, 1, 0),
        task(10, 1, 1, { linkedId: 10, linkedWithId: 11, quadrant: "backlog" }),
        task(11, 1, 2, { linkedId: 10, linkedWithId: 10, status: "done" }),
        task(12, 1, 3),
        task(30, 1, 0, { parentId: 10 }),
        task(31, 1, 0, { parentId: 11, status: "done" }),
        task(20, 2, 0),
      ],
    });
    const ids = (l: PhaseListDTO, phaseId: number) => tasksByPhase(l.phases, l.tasks).get(phaseId)!.map((t) => t.id);

    it("groups linked sub-tasks' two tasks into one card at the first one's position", () => {
      const cards = cardsOf(tasksByPhase(linkedList().phases, linkedList().tasks).get(1)!);
      expect(cards.map((c) => c.tasks.map((t) => t.id))).toEqual([[9], [10, 11], [12]]);
      expect(cards.map((c) => c.id)).toEqual([9, 10, 12]);
    });

    it("draws a linked card whose partner is missing as an ordinary card", () => {
      const only = tasksByPhase(linkedList().phases, linkedList().tasks).get(1)!.filter((t) => t.id !== 11);
      expect(cardsOf(only).map((c) => c.tasks.length)).toEqual([1, 1, 1]);
    });

    it("counts the tasks before a card for the API's order index", () => {
      const cards = cardsOf(tasksByPhase(linkedList().phases, linkedList().tasks).get(1)!);
      expect(taskIndexOfCard(cards, 0)).toBe(0);
      expect(taskIndexOfCard(cards, 1)).toBe(1);
      expect(taskIndexOfCard(cards, 2)).toBe(3);
      expect(taskIndexOfCard(cards, 99)).toBe(4);
    });

    it("moves both sections together, within a phase and to another", () => {
      expect(ids(moveTaskInList(linkedList(), 10, 1, 2), 1)).toEqual([9, 12, 10, 11]);
      expect(ids(moveTaskInList(linkedList(), 11, 1, 0), 1)).toEqual([10, 11, 9, 12]);
      const across = moveTaskInList(linkedList(), 11, 2, 0);
      expect(ids(across, 1)).toEqual([9, 12]);
      expect(ids(across, 2)).toEqual([10, 11, 20]);
      // Each section's sub-tasks follow its card.
      expect(across.tasks.filter((t) => t.parentId === 10 || t.parentId === 11).map((t) => t.phaseId)).toEqual([2, 2]);
    });

    it("removing one section leaves the other as an ordinary card", () => {
      const next = removeTask(linkedList(), 10);
      const other = next.tasks.find((t) => t.id === 11)!;
      expect(other).toMatchObject({ linkedId: null, linkedWithId: null });
      // Its own sub-task goes with the removed section, the other section's stays.
      expect(next.tasks.map((t) => t.id)).toEqual([9, 11, 12, 31, 20]);
    });

    it("counts each section and each sub-task once in progress", () => {
      const derived = withDerived(linkedList());
      // Phase 1: 9, 10, 11 (done), 12, 30, 31 (done).
      expect(derived.phases[0]!.progress).toMatchObject({ done: 2, total: 6 });
      expect(derived.progress).toMatchObject({ done: 2, total: 7 });
    });

    it("counts both sections' open tasks per quadrant in the dock", () => {
      const l = linkedList();
      l.tasks = l.tasks.map((t) => (t.id === 11 ? { ...t, status: "todo" as const, quadrant: "do" as const } : t));
      expect(quadrantCounts(l.tasks)).toMatchObject({ do: 1 });
    });

    it("applies a dock drop to both sections, but an ordinary edit to one", () => {
      const both = patchLinked(linkedList(), 10, { quadrant: "do", ownerId: 5 });
      expect(both.tasks.filter((t) => t.quadrant === "do").map((t) => [t.id, t.ownerId])).toEqual([[10, 5], [11, 5]]);
      const one = patchTask(linkedList(), 10, { quadrant: "do" });
      expect(one.tasks.filter((t) => t.quadrant === "do").map((t) => t.id)).toEqual([10]);
      // An unlinked task has no partner to reach.
      expect(patchLinked(linkedList(), 9, { quadrant: "do" }).tasks.filter((t) => t.quadrant === "do").map((t) => t.id)).toEqual([9]);
    });
  });

  it("keeps only phases that have both dates", () => {
    expect(datedPhases([phase(1), phase(2, { startDate: null, endDate: null })]).map((p) => p.id)).toEqual([1]);
  });
});
