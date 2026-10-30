import { describe, expect, it } from "vitest";
import { creatableName, filterTags, resolveTags, sortTags, toggleId } from "./tags";

const tags = [
  { id: 1, name: "urgent", color: "#ef4444" },
  { id: 2, name: "Backend", color: "#0ea5e9" },
  { id: 3, name: "Back office", color: "#10b981" },
];

describe("tags helpers", () => {
  it("sorts by name ignoring case", () => {
    expect(sortTags(tags).map((t) => t.id)).toEqual([3, 2, 1]);
  });
  it("filters by substring, case-insensitively", () => {
    expect(filterTags(tags, " BACK ").map((t) => t.id)).toEqual([3, 2]);
    expect(filterTags(tags, "").length).toBe(3);
    expect(filterTags(tags, "zzz")).toEqual([]);
  });
  it("offers creation only for a new, non-empty name", () => {
    expect(creatableName(tags, "  Design ")).toBe("Design");
    expect(creatableName(tags, "URGENT")).toBeNull();
    expect(creatableName(tags, "   ")).toBeNull();
    expect(creatableName(tags, "x".repeat(41))).toBeNull();
  });
  it("resolves ids, dropping unknown ones", () => {
    expect(resolveTags([1, 99, 2], tags).map((t) => t.id)).toEqual([2, 1]);
  });
  it("toggles ids", () => {
    expect(toggleId([1, 2], 2)).toEqual([1]);
    expect(toggleId([1], 2)).toEqual([1, 2]);
  });
});
