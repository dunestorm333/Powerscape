import { describe, expect, it } from "vitest";
import { EXPANDED_KEY, readExpanded, writeExpanded } from "./expandedProjects";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
}

describe("expanded projects storage", () => {
  it("round-trips per user without touching other users' rows", () => {
    const s = memoryStorage();
    writeExpanded(s, 1, [3, 2]);
    writeExpanded(s, 7, [9]);
    expect(readExpanded(s, 1)).toEqual([2, 3]);
    expect(readExpanded(s, 7)).toEqual([9]);
    expect(readExpanded(s, 2)).toEqual([]);
  });

  it("ignores garbage and missing or throwing storage", () => {
    expect(readExpanded(memoryStorage({ [EXPANDED_KEY]: "{not json" }), 1)).toEqual([]);
    expect(readExpanded(memoryStorage({ [EXPANDED_KEY]: JSON.stringify({ 1: ["x", 4, -1] }) }), 1)).toEqual([4]);
    expect(readExpanded(undefined, 1)).toEqual([]);
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readExpanded(throwing, 1)).toEqual([]);
    expect(() => writeExpanded(throwing, 1, [1])).not.toThrow();
  });
});
