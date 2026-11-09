import { describe, expect, it } from "vitest";
import { addMonths, monthGrid, monthLabel, rangeLabel } from "./dateRange";

describe("monthGrid", () => {
  it("covers the month in whole Monday-first weeks", () => {
    const weeks = monthGrid("2026-11-15");
    expect(weeks[0]![0]).toBe("2026-10-26");
    expect(weeks.at(-1)!.at(-1)).toBe("2026-12-06");
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks).toHaveLength(6);
  });

  it("uses only as many weeks as the month needs", () => {
    // 1 Feb 2027 is a Monday and the month has 28 days.
    expect(monthGrid("2027-02-10")).toHaveLength(4);
    expect(monthGrid("2027-02-10")[0]![0]).toBe("2027-02-01");
    expect(monthGrid("2026-02-10")).toHaveLength(5);
  });
});

describe("addMonths", () => {
  it("moves across year ends and returns the first of the month", () => {
    expect(addMonths("2026-11-20", 2)).toBe("2027-01-01");
    expect(addMonths("2026-01-31", -1)).toBe("2025-12-01");
    expect(monthLabel("2026-11-20")).toBe("November 2026");
  });
});

describe("labels", () => {
  it("formats a range compactly", () => {
    expect(rangeLabel({ start: "2026-11-04", end: "2026-11-05" })).toBe("4 Nov – 5 Nov 2026");
    expect(rangeLabel({ start: "2026-11-04", end: "2026-11-04" })).toBe("4 Nov 2026");
    expect(rangeLabel({ start: "2026-12-30", end: "2027-01-02" })).toBe("30 Dec 2026 – 2 Jan 2027");
  });
});
