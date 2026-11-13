import type { ActivityEntryDTO, ActivityPageDTO } from "@powerscape/shared";
import { describe, expect, it } from "vitest";
import { activityEntries, activitySummary, exactTime, undoneText } from "./activity";

const now = Date.parse("2026-11-12T12:00:00.000Z");
const sam = { id: 1, name: "Sam", avatarUrl: null, accentColor: null };

function entry(id: string, over: Partial<ActivityEntryDTO> = {}): ActivityEntryDTO {
  return {
    id,
    batchId: id,
    createdAt: "2026-11-12T09:00:00.000Z",
    actor: sam,
    subject: { type: "task", id: 10, name: "Build" },
    changes: [{ type: "status", from: "todo", to: "review" }],
    cause: null,
    undone: null,
    viaKey: null,
    ...over,
  };
}

const page = (entries: ActivityEntryDTO[], total = entries.length, nextCursor: string | null = null): ActivityPageDTO => ({
  entries,
  total,
  nextCursor,
});

describe("activity section helpers", () => {
  it("summarises the log for the collapsed header", () => {
    expect(activitySummary(page([entry("a"), entry("b")], 12), { perspective: "task" }, now)).toBe(
      "12 · Sam moved it to Review 3 h ago",
    );
    expect(activitySummary(page([entry("a")], 1), { perspective: "project" }, now)).toBe("1 · Sam moved Build to Review 3 h ago");
    expect(activitySummary(page([]), { perspective: "task" }, now)).toBe("No activity yet");
    expect(activitySummary(undefined, { perspective: "task" }, now)).toBeNull();
  });

  it("flattens pages newest first without repeats", () => {
    const list = activityEntries([page([entry("a"), entry("b")], 3, "b"), page([entry("b"), entry("c")], 3)]);
    expect(list.map((e) => e.id)).toEqual(["a", "b", "c"]);
    expect(activityEntries(undefined)).toEqual([]);
  });

  it("says who undid an entry and when", () => {
    expect(undoneText(entry("a"), now)).toBeNull();
    const undone = entry("a", { undone: { by: { ...sam, id: 2, name: "Alex" }, at: "2026-11-12T11:55:00.000Z" } });
    expect(undoneText(undone, now)).toBe("undone by Alex 5 min ago");
  });

  it("gives the exact time, or the input when it isn't one", () => {
    expect(exactTime("2026-11-12T09:00:00.000Z")).toMatch(/2026/);
    expect(exactTime("nope")).toBe("nope");
  });
});
