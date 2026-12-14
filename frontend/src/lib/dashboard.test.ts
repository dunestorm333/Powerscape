import type { DashboardTaskDTO, NeedsYouReason } from "@powerscape/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { greeting, groupNeedsYou, readDashboardScope, writeDashboardScope } from "./dashboard";

function task(id: number, reason: NeedsYouReason, isPinned = false): DashboardTaskDTO {
  return {
    id,
    title: `Task ${id}`,
    status: "todo",
    priority: null,
    reminderAt: null,
    dueStatus: null,
    reason,
    isPinned,
    ownerId: null,
    ownerName: null,
    projectId: 1,
    projectName: "Apollo",
    phaseId: 1,
    phaseName: "Build",
    phaseLocked: false,
    blockedBy: null,
    tags: [],
  };
}

describe("groupNeedsYou", () => {
  it("groups by reason in the fixed order, pinned first, and leaves out empty groups", () => {
    const groups = groupNeedsYou([task(1, "in_review"), task(2, "overdue"), task(3, "high_priority"), task(4, "overdue", true), task(5, "overdue")]);
    expect(groups.map((g) => g.reason)).toEqual(["overdue", "high_priority", "in_review"]);
    expect(groups[0]!.tasks.map((t) => t.id)).toEqual([4, 2, 5]);
  });

  it("keeps only the first rows in display order with a limit", () => {
    const groups = groupNeedsYou([task(1, "in_review"), task(2, "overdue"), task(3, "due_today"), task(4, "overdue")], 3);
    expect(groups.map((g) => [g.reason, g.tasks.map((t) => t.id)])).toEqual([
      ["overdue", [2, 4]],
      ["due_today", [3]],
    ]);
  });
});

describe("the remembered scope", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubStorage() {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    return store;
  }

  it("is Mine until a person chooses, and is kept per person", () => {
    stubStorage();
    expect(readDashboardScope(1)).toBe("mine");
    writeDashboardScope(1, "workspace");
    expect(readDashboardScope(1)).toBe("workspace");
    expect(readDashboardScope(2)).toBe("mine");
  });

  it("falls back to Mine on an unknown value or blocked storage", () => {
    stubStorage().set("powerscape-dashboard-scope:1", "everything");
    expect(readDashboardScope(1)).toBe("mine");
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(readDashboardScope(1)).toBe("mine");
    expect(() => writeDashboardScope(1, "workspace")).not.toThrow();
  });
});

describe("greeting", () => {
  it("follows the local hour", () => {
    expect(greeting("2026-12-14T08:05")).toBe("Good morning");
    expect(greeting("2026-12-14T13:00")).toBe("Good afternoon");
    expect(greeting("2026-12-14T19:30")).toBe("Good evening");
  });
});
