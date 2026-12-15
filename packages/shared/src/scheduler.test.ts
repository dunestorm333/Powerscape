import { describe, expect, it } from "vitest";
import { addDays, createWorkingCalendar } from "./calendar.js";
import {
  autoShift,
  previewMove,
  pullChainEarlier,
  wouldCreateCycle,
  type DependencyType,
  type ScheduleDependency,
  type ScheduledProject,
} from "./scheduler.js";

// 2026-01-05 is a Monday.
const cal = createWorkingCalendar();

function schedule(...projects: [number, string, string, boolean?][]): Map<number, ScheduledProject> {
  return new Map(
    projects.map(([id, startDate, endDate, isPinned]) => [id, { id, startDate, endDate, isPinned: isPinned ?? false }]),
  );
}

function dep(source: number, target: number, type: DependencyType = "FS", lagDays = 0): ScheduleDependency {
  return { sourceProjectId: source, targetProjectId: target, type, lagDays };
}

describe("autoShift", () => {
  it("pushes a finish-to-start successor to the next working day", () => {
    const projects = schedule([1, "2026-01-05", "2026-01-09"], [2, "2026-01-12", "2026-01-16"]);
    const { changes } = previewMove(1, "2026-01-12", "2026-01-16", projects, [dep(1, 2)], cal);
    expect(changes.get(2)).toEqual({
      oldStart: "2026-01-12",
      oldEnd: "2026-01-16",
      newStart: "2026-01-19",
      newEnd: "2026-01-23",
    });
  });

  it("treats a weekend start after a Friday finish as met", () => {
    const projects = schedule([1, "2026-01-05", "2026-01-09"], [2, "2026-01-10", "2026-01-10"]);
    expect(autoShift(1, projects, [dep(1, 2)], cal).changes.size).toBe(0);
  });

  it("pushes a successor that starts on the predecessor's last day to the next working day", () => {
    const projects = schedule([1, "2026-01-05", "2026-01-09"], [2, "2026-01-09", "2026-01-09"]);
    expect(autoShift(1, projects, [dep(1, 2)], cal).changes.get(2)?.newStart).toBe("2026-01-12");
  });

  it("respects every predecessor in a diamond (A→B→C and A→C)", () => {
    const projects = schedule(
      [1, "2026-01-05", "2026-01-09"],
      [2, "2026-01-12", "2026-01-16"],
      [3, "2026-01-19", "2026-01-23"],
    );
    const deps = [dep(1, 3), dep(1, 2), dep(2, 3)];
    const { changes } = previewMove(1, "2026-01-12", "2026-01-16", projects, deps, cal);
    expect(changes.get(2)?.newStart).toBe("2026-01-19");
    expect(changes.get(3)?.newStart).toBe("2026-01-26");
    expect(changes.get(3)?.newEnd).toBe("2026-01-30");
  });

  it("orders changes topologically after the moved project", () => {
    const projects = schedule(
      [1, "2026-01-05", "2026-01-09"],
      [2, "2026-01-12", "2026-01-16"],
      [3, "2026-01-19", "2026-01-23"],
    );
    const { changes } = previewMove(1, "2026-01-12", "2026-01-16", projects, [dep(2, 3), dep(1, 2)], cal);
    expect([...changes.keys()]).toEqual([1, 2, 3]);
  });

  it("never pulls dependents earlier when a predecessor moves back", () => {
    const projects = schedule([1, "2026-01-12", "2026-01-16"], [2, "2026-01-19", "2026-01-23"]);
    const { changes, conflicts } = previewMove(1, "2026-01-05", "2026-01-09", projects, [dep(1, 2)], cal);
    expect([...changes.keys()]).toEqual([1]);
    expect(conflicts).toEqual([]);
  });

  it("leaves dependents alone when there is still slack", () => {
    const projects = schedule([1, "2026-01-05", "2026-01-09"], [2, "2026-02-02", "2026-02-06"]);
    const { changes } = previewMove(1, "2026-01-12", "2026-01-16", projects, [dep(1, 2)], cal);
    expect(changes.has(2)).toBe(false);
  });

  it("applies start-to-start constraints with lag", () => {
    const projects = schedule([1, "2026-01-05", "2026-01-16"], [2, "2026-01-07", "2026-01-09"]);
    const { changes } = previewMove(1, "2026-01-12", "2026-01-23", projects, [dep(1, 2, "SS", 2)], cal);
    expect(changes.get(2)).toMatchObject({ newStart: "2026-01-14", newEnd: "2026-01-16" });
  });

  it("applies finish-to-finish constraints to the end date", () => {
    const projects = schedule([1, "2026-01-05", "2026-01-16"], [2, "2026-01-12", "2026-01-16"]);
    const { changes } = previewMove(1, "2026-01-12", "2026-01-23", projects, [dep(1, 2, "FF")], cal);
    expect(changes.get(2)).toMatchObject({ newStart: "2026-01-19", newEnd: "2026-01-23" });
  });

  it("supports leads (negative lag)", () => {
    const projects = schedule([1, "2026-01-05", "2026-01-09"], [2, "2026-01-05", "2026-01-06"]);
    const { changes } = autoShift(1, projects, [dep(1, 2, "FS", -2)], cal);
    expect(changes.get(2)).toMatchObject({ newStart: "2026-01-08", newEnd: "2026-01-09" });
  });

  it("reports pinned projects as conflicts instead of moving them", () => {
    const projects = schedule(
      [1, "2026-01-05", "2026-01-09"],
      [2, "2026-01-12", "2026-01-16", true],
      [3, "2026-01-19", "2026-01-23"],
    );
    const { changes, conflicts } = previewMove(1, "2026-01-12", "2026-01-16", projects, [dep(1, 2), dep(2, 3)], cal);
    expect(conflicts).toEqual([{ projectId: 2, requiredStart: "2026-01-19" }]);
    expect(changes.has(2)).toBe(false);
    expect(changes.has(3)).toBe(false);
  });

  it("does not mutate its inputs", () => {
    const projects = schedule([1, "2026-01-12", "2026-01-16"], [2, "2026-01-12", "2026-01-16"]);
    const deps = [dep(1, 2)];
    const snapshot = JSON.stringify([...projects]);
    autoShift(1, projects, deps, cal);
    expect(JSON.stringify([...projects])).toBe(snapshot);
  });

  it("throws on cycles", () => {
    const projects = schedule([1, "2026-01-05", "2026-01-09"], [2, "2026-01-12", "2026-01-16"]);
    expect(() => autoShift(1, projects, [dep(1, 2), dep(2, 1)], cal)).toThrow(/cycle/);
  });

  it("shifts a 200-project chain well under 100ms", () => {
    const entries: [number, string, string][] = [];
    for (let i = 0; i < 200; i++) {
      const start = addDays("2026-01-05", i * 7);
      entries.push([i, start, addDays(start, 4)]);
    }
    const projects = schedule(...entries);
    const deps = entries.slice(1).map(([id]) => dep(id - 1, id));
    const t0 = Date.now();
    const { changes } = previewMove(0, "2026-01-12", "2026-01-16", projects, deps, cal);
    expect(Date.now() - t0).toBeLessThan(100);
    expect(changes.size).toBe(200);
  });
});

describe("wouldCreateCycle", () => {
  const deps = [dep(1, 2), dep(2, 3)];
  it("detects self links and indirect cycles", () => {
    expect(wouldCreateCycle(deps, 1, 1)).toBe(true);
    expect(wouldCreateCycle(deps, 3, 1)).toBe(true);
  });
  it("allows links that keep the graph acyclic", () => {
    expect(wouldCreateCycle(deps, 1, 3)).toBe(false);
    expect(wouldCreateCycle(deps, 4, 1)).toBe(false);
  });
});

describe("chains after a completed project", () => {
  const done = (projects: Map<number, ScheduledProject>, id: number, completedOn: string) => {
    const next = new Map(projects);
    next.set(id, { ...projects.get(id)!, isPinned: true, completedOn });
    return next;
  };

  it("lets a successor be moved up to the day after its predecessor really finished", () => {
    const projects = done(schedule([1, "2026-01-05", "2026-01-16"], [2, "2026-01-19", "2026-01-23"]), 1, "2026-01-09");
    expect(previewMove(2, "2026-01-12", "2026-01-16", projects, [dep(1, 2)], cal).changes.size).toBe(1);
    // Before the day it finished is too early: the move is refused.
    const early = previewMove(2, "2026-01-08", "2026-01-14", projects, [dep(1, 2)], cal);
    expect(early.conflicts).toEqual([{ projectId: 2, requiredStart: "2026-01-12", waitsOn: 1 }]);
    // Nor before an active predecessor's planned end; one not yet started doesn't hold it up.
    const unfinished = schedule([1, "2026-01-05", "2026-01-16"], [2, "2026-01-19", "2026-01-23"]);
    const active = new Map(unfinished).set(1, { ...unfinished.get(1)!, inProgress: true });
    expect(previewMove(2, "2026-01-14", "2026-01-20", active, [dep(1, 2)], cal).conflicts).toEqual([{ projectId: 2, requiredStart: "2026-01-19", waitsOn: 1 }]);
    expect(previewMove(2, "2026-01-08", "2026-01-14", unfinished, [dep(1, 2)], cal).conflicts).toEqual([]);
    // Nor when the move is later.
    const behind = done(schedule([1, "2026-01-05", "2026-01-16"], [2, "2026-01-05", "2026-01-09"]), 1, "2026-01-16");
    expect(previewMove(2, "2026-01-07", "2026-01-13", behind, [dep(1, 2)], cal).conflicts).toEqual([]);
  });

  it("pulls the chain up by as much as the predecessor finished early", () => {
    const before = schedule([1, "2026-01-05", "2026-01-16"], [2, "2026-01-19", "2026-01-23"], [3, "2026-01-26", "2026-01-30"]);
    const changes = pullChainEarlier(1, before, done(before, 1, "2026-01-09"), [dep(1, 2), dep(2, 3)], new Set([2, 3]), "2026-01-01", cal);
    expect(changes.get(2)).toMatchObject({ newStart: "2026-01-12", newEnd: "2026-01-16" });
    expect(changes.get(3)).toMatchObject({ newStart: "2026-01-19", newEnd: "2026-01-23" });
  });

  it("keeps a planned gap, waits on other predecessors and never starts before the given day", () => {
    const before = schedule([1, "2026-01-05", "2026-01-16"], [2, "2026-01-21", "2026-01-23"], [4, "2026-01-05", "2026-01-13"]);
    const now = done(before, 1, "2026-01-09");
    expect(pullChainEarlier(1, before, now, [dep(1, 2)], new Set([2]), "2026-01-01", cal).get(2)?.newStart).toBe("2026-01-14");
    // Project 4 still runs to the 13th, so the earliest start moves up 3 days (19th to 14th), not 5.
    expect(pullChainEarlier(1, before, now, [dep(1, 2), dep(4, 2)], new Set([2]), "2026-01-01", cal).get(2)?.newStart).toBe("2026-01-16");
    expect(pullChainEarlier(1, before, now, [dep(1, 2)], new Set([2]), "2026-01-17", cal).get(2)?.newStart).toBe("2026-01-19");
    // Projects already under way keep their dates.
    expect(pullChainEarlier(1, before, now, [dep(1, 2)], new Set(), "2026-01-01", cal).size).toBe(0);
  });
});
