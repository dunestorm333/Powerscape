import { defaultCalendar, type PhaseDTO } from "@powerscape/shared";
import { describe, expect, it } from "vitest";
import { chainTargets, phaseLinks, predecessorOptions, previewDependencyAdd, UNSCHEDULED_LINK_REASON } from "./phaseDependencies";

function phase(id: number, overrides: Partial<PhaseDTO> = {}): PhaseDTO {
  return {
    id,
    projectId: 1,
    name: `P${id}`,
    description: "",
    orderIndex: id,
    startDate: "2026-11-02",
    endDate: null,
    unblockedAt: null,
    progress: { done: 0, total: 1, percent: 0 },
    isBlocked: false,
    waitingOn: [],
    waitingOnIds: [],
    waitingOnIndirectIds: [],
    escalation: "on_track",
    createdAt: "",
    updatedAt: "",
    ...overrides,
  };
}

const dep = (id: number, sourcePhaseId: number, targetPhaseId: number) => ({ id, sourcePhaseId, targetPhaseId });

describe("predecessor options", () => {
  it("lists other phases in order, without existing predecessors, and disables ones that would loop", () => {
    const phases = [phase(3), phase(1), phase(2), phase(4)];
    // 1 -> 2 -> 3: phase 2 already depends on 1; 3 depends on 2.
    const deps = [dep(10, 1, 2), dep(11, 2, 3)];
    const options = predecessorOptions(2, phases, deps);
    expect(options.map((o) => o.phase.id)).toEqual([3, 4]);
    expect(options.find((o) => o.phase.id === 3)!.disabledReason).toMatch(/already depends/);
    expect(options.find((o) => o.phase.id === 4)!.disabledReason).toBeNull();
  });

  it("disables phases downstream through several links", () => {
    const deps = [dep(1, 1, 2), dep(2, 2, 3)];
    const options = predecessorOptions(1, [phase(1), phase(2), phase(3)], deps);
    expect(options.every((o) => o.disabledReason !== null)).toBe(true);
  });
});

describe("unscheduled phases and links", () => {
  it("lets an unscheduled phase wait on scheduled ones, never on another unscheduled one", () => {
    const phases = [phase(1), phase(2, { startDate: null }), phase(3), phase(4, { startDate: null })];
    const own = predecessorOptions(2, phases, []);
    expect(own.find((o) => o.phase.id === 1)!.disabledReason).toBeNull();
    expect(own.find((o) => o.phase.id === 4)!.disabledReason).toBe(UNSCHEDULED_LINK_REASON);
    const options = predecessorOptions(3, phases, []);
    expect(options.find((o) => o.phase.id === 2)!.disabledReason).toBe(UNSCHEDULED_LINK_REASON);
    expect(options.find((o) => o.phase.id === 1)!.disabledReason).toBeNull();
  });

  it("drops a chain from a scheduled phase on an unscheduled one, but never from an unscheduled one", () => {
    const phases = [phase(1), phase(2, { startDate: null }), phase(3)];
    const targets = chainTargets(1, phases, []);
    expect(targets.get(2)).toBeNull();
    expect(targets.get(3)).toBeNull();
    expect(chainTargets(2, phases, []).get(3)).toBe(UNSCHEDULED_LINK_REASON);
  });
});

describe("phase links", () => {
  it("orders predecessors incomplete first, then by phase order; successors by phase order", () => {
    const phases = [
      phase(1, { progress: { done: 1, total: 1, percent: 100 } }),
      phase(2),
      phase(3),
      phase(4),
      phase(5),
    ];
    const deps = [dep(10, 1, 4), dep(11, 3, 4), dep(12, 2, 4), dep(13, 4, 5)];
    const links = phaseLinks(4, phases, deps);
    expect(links.predecessors.map((c) => [c.phase.id, c.complete, c.dependencyId])).toEqual([
      [2, false, 12],
      [3, false, 11],
      [1, true, 10],
    ]);
    expect(links.successors.map((c) => c.phase.id)).toEqual([5]);
  });

  it("an empty predecessor counts as complete", () => {
    const links = phaseLinks(2, [phase(1, { progress: { done: 0, total: 0, percent: null } }), phase(2)], [dep(1, 1, 2)]);
    expect(links.predecessors[0]!.complete).toBe(true);
  });
});

describe("dependency add preview", () => {
  it("pushes the successor to start after the predecessor ends, carrying its reminders", () => {
    const phases = [
      { id: 1, startDate: "2026-11-02", endDate: "2026-11-13" },
      { id: 2, startDate: "2026-11-09", endDate: "2026-11-11" },
    ];
    const tasks = [
      { id: 100, phaseId: 1, reminderAt: "2026-11-13T09:00" },
      { id: 200, phaseId: 2, reminderAt: "2026-11-11T14:30" },
      { id: 201, phaseId: 2, reminderAt: null },
    ];
    const result = previewDependencyAdd(2, 1, phases, tasks, [], defaultCalendar);
    expect(result.phaseChanges).toEqual([
      { phaseId: 2, oldStart: "2026-11-09", oldEnd: "2026-11-11", newStart: "2026-11-16", newEnd: "2026-11-18", shiftDays: 5 },
    ]);
    expect(result.reminderChanges).toEqual([{ taskId: 200, oldReminder: "2026-11-11T14:30", newReminder: "2026-11-18T14:30" }]);
  });

  it("moves nothing when the link is already satisfied", () => {
    const phases = [
      { id: 1, startDate: "2026-11-02", endDate: "2026-11-06" },
      { id: 2, startDate: "2026-11-16", endDate: "2026-11-18" },
    ];
    expect(previewDependencyAdd(2, 1, phases, [], [], defaultCalendar).phaseChanges).toEqual([]);
  });
});
