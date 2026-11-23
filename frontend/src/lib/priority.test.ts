import { describe, expect, it } from "vitest";
import { byPriority } from "@powerscape/shared";
import { hasActiveFilters, isSubtaskDimmed, matchesPriorities, NO_FILTERS, splitHidden, toFullIndex } from "./kanbanFilters";
import { chipPriorities, lastChip, priorityChip, scopeChips, takePriorityKey, toggleChip, type SearchChip } from "./search";
import { PRIORITY_COLOR } from "./priority";

describe("the Priority filter", () => {
  const t = (id: number, priority: "low" | "medium" | "high" | null) => ({ id, status: "todo" as const, tagIds: [], priority });

  it("keeps tasks of any selected priority; one with none never matches", () => {
    const f = { ...NO_FILTERS, priorities: ["high", "low"] as const };
    expect(hasActiveFilters({ ...NO_FILTERS, priorities: ["high"] })).toBe(true);
    expect(splitHidden([t(1, "high"), t(2, "medium"), t(3, null), t(4, "low")], f)).toEqual({ visible: [t(1, "high"), t(4, "low")], hidden: 2 });
    expect(matchesPriorities(t(1, null), [])).toBe(true);
    expect(matchesPriorities(t(1, null), ["low"])).toBe(false);
  });

  it("treats a sub-task as having its parent's priority", () => {
    const parent = t(1, "high");
    const sub = { id: 2, status: "todo" as const, tagIds: [] };
    expect(isSubtaskDimmed(parent, sub, { ...NO_FILTERS, priorities: ["high"] })).toBe(false);
    expect(isSubtaskDimmed(t(1, "low"), sub, { ...NO_FILTERS, priorities: ["high"] })).toBe(true);
  });
});

describe("cards sorted by priority", () => {
  it("map a drop among the sorted cards to the server's order", () => {
    // Server order 1..4; shown High (3), Medium (1), then none (2, 4).
    const full = [
      { id: 1, priority: "medium" as const },
      { id: 2, priority: null },
      { id: 3, priority: "high" as const },
      { id: 4, priority: null },
    ];
    const shown = [...full].sort(byPriority);
    expect(shown.map((c) => c.id)).toEqual([3, 1, 2, 4]);
    // Dropping a card between 2 and 4 on screen puts it before 4 in the server's order.
    expect(toFullIndex(full, shown, 3)).toBe(3);
    // Before the High card on screen: before 3 in the server's order.
    expect(toFullIndex(full, shown, 0)).toBe(2);
    // Same order on both sides: the slot is the index.
    expect(toFullIndex(full, full, 1)).toBe(1);
  });
});

describe("the search's priority key", () => {
  it("takes $h, $m or $l off the start, or right after a kind prefix", () => {
    expect(takePriorityKey("$h")).toEqual({ priority: "high", rest: "" });
    expect(takePriorityKey("$Mspec")).toEqual({ priority: "medium", rest: "spec" });
    expect(takePriorityKey("  $l")).toEqual({ priority: "low", rest: "  " });
    expect(takePriorityKey("!$h")).toEqual({ priority: "high", rest: "!" });
    expect(takePriorityKey("!$hlaunch")).toEqual({ priority: "high", rest: "!launch" });
    // A lone "$" waits for its letter; other letters and later positions are ordinary text.
    expect(takePriorityKey("$")).toBeNull();
    expect(takePriorityKey("$x")).toBeNull();
    expect(takePriorityKey("cost $h")).toBeNull();
  });

  it("toggles one chip per level, in the level's colour, and applies in every scope", () => {
    const high = priorityChip("high");
    expect(high).toEqual({ kind: "priority", id: 3, label: "High", color: PRIORITY_COLOR.high });
    const ann: SearchChip = { kind: "members", id: 4, label: "Ann" };
    const chips = toggleChip(toggleChip([ann], high), priorityChip("low"));
    expect(chipPriorities(chips)).toEqual(["high", "low"]);
    expect(chipPriorities(toggleChip(chips, high))).toEqual(["low"]);
    expect(scopeChips(chips, "board").map((c) => c.kind)).toEqual(["priority", "priority"]);
    expect(scopeChips(chips, "backlog").map((c) => c.kind)).toEqual(["members", "priority", "priority"]);
    expect(lastChip(chips, "board")).toEqual(priorityChip("low"));
  });
});
