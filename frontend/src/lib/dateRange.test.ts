import { describe, expect, it } from "vitest";
import { addMonths, monthGrid, monthLabel, pickDay, previewRange, rangeDays, rangeLabel, shiftMonth } from "./dateRange";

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

  it("shifts a day by months, clamping to the shorter month", () => {
    expect(shiftMonth("2026-10-31", 1)).toBe("2026-11-30");
    expect(shiftMonth("2026-03-31", -1)).toBe("2026-02-28");
    expect(shiftMonth("2026-12-15", 1)).toBe("2027-01-15");
  });
});

describe("pickDay", () => {
  it("starts a range on the first click and finishes it on the second", () => {
    const first = pickDay(null, "2026-11-04");
    expect(first).toEqual({ anchor: "2026-11-04", range: null });
    expect(pickDay(first.anchor, "2026-11-09")).toEqual({ anchor: null, range: { start: "2026-11-04", end: "2026-11-09" } });
  });

  it("makes a one-day range when the same day is clicked twice", () => {
    expect(pickDay("2026-11-04", "2026-11-04").range).toEqual({ start: "2026-11-04", end: "2026-11-04" });
  });

  it("restarts from an earlier day instead of swapping", () => {
    expect(pickDay("2026-11-04", "2026-11-02")).toEqual({ anchor: "2026-11-02", range: null });
  });
});

describe("previewRange", () => {
  const range = { start: "2026-11-01", end: "2026-11-02" };
  it("shows the saved range when nothing is pending", () => {
    expect(previewRange(range, null, "2026-11-20")).toBe(range);
  });
  it("runs from the anchor to the hovered day, never backwards", () => {
    expect(previewRange(range, "2026-11-04", "2026-11-08")).toEqual({ start: "2026-11-04", end: "2026-11-08" });
    expect(previewRange(range, "2026-11-04", "2026-11-01")).toEqual({ start: "2026-11-04", end: "2026-11-04" });
    expect(previewRange(range, "2026-11-04", null)).toEqual({ start: "2026-11-04", end: "2026-11-04" });
  });
});

describe("labels", () => {
  it("formats a range compactly", () => {
    expect(rangeLabel({ start: "2026-11-04", end: "2026-11-05" })).toBe("4 Nov – 5 Nov 2026");
    expect(rangeLabel({ start: "2026-11-04", end: "2026-11-04" })).toBe("4 Nov 2026");
    expect(rangeLabel({ start: "2026-12-30", end: "2027-01-02" })).toBe("30 Dec 2026 – 2 Jan 2027");
    expect(rangeDays({ start: "2026-11-04", end: "2026-11-05" })).toBe(2);
  });
});
