import { describe, expect, it } from "vitest";
import { bands, computeRange, isoWeek, PX_PER_DAY, Scale, shortDate, ticks, ZOOM_LABELS, ZOOM_LEVELS } from "./timelineScale";

describe("timeline scale", () => {
  it("pads the range to whole months around projects and today", () => {
    expect(computeRange(["2026-03-15", "2026-05-02"], "2026-04-01")).toEqual({ start: "2026-02-01", end: "2026-08-01" });
    expect(computeRange([], "2026-12-10")).toEqual({ start: "2026-11-01", end: "2027-03-01" });
  });

  it("maps inclusive date ranges to bar geometry", () => {
    const scale = new Scale({ start: "2026-01-01", end: "2026-03-01" }, "month");
    expect(scale.bar("2026-01-01", "2026-01-01")).toEqual({ x: 0, width: 10 });
    expect(scale.bar("2026-01-03", "2026-01-07")).toEqual({ x: 20, width: 50 });
    expect(scale.width).toBe(590);
    expect(scale.days(14)).toBe(1);
    expect(scale.days(-26)).toBe(-3);
  });

  it("labels quarters and months", () => {
    const scale = new Scale({ start: "2026-01-01", end: "2026-07-01" }, "quarter");
    const { major, minor } = ticks(scale, "quarter");
    expect(major.map((t) => t.label)).toEqual(["Q1 2026", "Q2 2026"]);
    expect(minor).toHaveLength(6);
  });

  it("labels half-years with quarters as minor lines at half-year zoom", () => {
    const scale = new Scale({ start: "2026-01-01", end: "2027-01-01" }, "half");
    const { major, minor } = ticks(scale, "half");
    // Major bands break on the Jan 1 and Jul 1 boundaries and carry the year.
    expect(major.map((t) => t.date)).toEqual(["2026-01-01", "2026-07-01"]);
    expect(major.map((t) => t.label)).toEqual(["H1 2026", "H2 2026"]);
    expect(major.map((t) => t.x)).toEqual([0, scale.x("2026-07-01")]);
    // Months would be ~54 px apart here, so the minor lines fall to the quarter starts.
    expect(minor.map((t) => t.date)).toEqual(["2026-01-01", "2026-04-01", "2026-07-01", "2026-10-01"]);
    expect(minor.map((t) => t.label)).toEqual(["Q1", "Q2", "Q3", "Q4"]);
  });

  it("orders the zoom levels finest to coarsest", () => {
    // Half-year is the coarsest of the four (Phase 6.11), yet one at 1.8 px/day (~328 px) reads
    // about as wide as a quarter does at 3.5 px/day (~320 px).
    expect(PX_PER_DAY.week).toBeGreaterThan(PX_PER_DAY.month);
    expect(PX_PER_DAY.month).toBeGreaterThan(PX_PER_DAY.quarter);
    expect(PX_PER_DAY.quarter).toBeGreaterThan(PX_PER_DAY.half);
    expect(181 * PX_PER_DAY.half).toBeCloseTo(90 * PX_PER_DAY.quarter, -2);
  });

  it("alternates band shading across half-year boundaries", () => {
    // The range opens mid-half-year, so the first band starts at Jan 1, not at the range start.
    const scale = new Scale({ start: "2025-12-01", end: "2026-12-01" }, "half");
    const { major } = ticks(scale, "half");
    expect(major.map((t) => t.label)).toEqual(["H1 2026", "H2 2026"]);
    const bs = bands(major, scale.width);
    expect(bs.map((b) => b.shaded)).toEqual([false, true]);
    expect(bs[0]!.x).toBeCloseTo(31 * PX_PER_DAY.half, 6);
    expect(bs[0]!.width).toBeCloseTo(181 * PX_PER_DAY.half, 6); // H1: 1 Jan → 1 Jul
    expect(bs[1]!.width).toBeCloseTo(153 * PX_PER_DAY.half, 6); // H2: 1 Jul → the range end
  });

  it("draws half-years at 1.8 px per day, listed last in the pill as Half-year", () => {
    expect(PX_PER_DAY.half).toBe(1.8);
    expect(new Scale({ start: "2026-01-01", end: "2026-07-01" }, "half").pxPerDay).toBe(1.8);
    // 181 days of H1 2026 at 1.8 px/day.
    expect(new Scale({ start: "2026-01-01", end: "2026-07-01" }, "half").width).toBeCloseTo(325.8, 6);
    expect(ZOOM_LEVELS).toEqual(["week", "month", "quarter", "half"]);
    expect(ZOOM_LEVELS.map((z) => ZOOM_LABELS[z])).toEqual(["Week", "Month", "Quarter", "Half-year"]);
  });

  it("labels half-years and quarters across a year boundary, from a range opening mid-half", () => {
    // computeRange pads to whole months, so a range can open in any month: no tick at its start.
    const scale = new Scale({ start: "2026-05-01", end: "2027-09-01" }, "half");
    const { major, minor } = ticks(scale, "half");
    expect(major.map((t) => [t.date, t.label])).toEqual([
      ["2026-07-01", "H2 2026"],
      ["2027-01-01", "H1 2027"],
      ["2027-07-01", "H2 2027"],
    ]);
    expect(minor.map((t) => [t.date, t.label])).toEqual([
      ["2026-07-01", "Q3"],
      ["2026-10-01", "Q4"],
      ["2027-01-01", "Q1"],
      ["2027-04-01", "Q2"],
      ["2027-07-01", "Q3"],
    ]);
    // Every tick sits at its date's left edge: 61 days (May + June) in at 1.8 px/day, and so on.
    expect(major[0]!.x).toBeCloseTo(61 * 1.8, 6);
    for (const t of [...major, ...minor]) expect(t.x).toBe(scale.x(t.date));
    // Bands start at the first half-year boundary and alternate from there.
    expect(bands(major, scale.width).map((b) => b.shaded)).toEqual([false, true, false]);
  });

  it("keeps a project at the same dates when switching to and from half-year", () => {
    const range = { start: "2026-01-01", end: "2027-01-01" };
    for (const zoom of ZOOM_LEVELS) {
      const scale = new Scale(range, zoom);
      const bar = scale.bar("2026-03-02", "2026-03-15");
      // The same 60 days in and 14 days long at every zoom; only the pixels per day change.
      expect(bar.x).toBeCloseTo(60 * PX_PER_DAY[zoom], 6);
      expect(bar.width).toBeCloseTo(14 * PX_PER_DAY[zoom], 6);
      expect(scale.days(bar.x)).toBe(60);
      expect(scale.days(bar.width)).toBe(14);
    }
  });

  it("puts minor ticks on Mondays at month zoom", () => {
    const scale = new Scale({ start: "2026-01-01", end: "2026-02-01" }, "month");
    const { major, minor } = ticks(scale, "month");
    expect(major.map((t) => t.label)).toEqual(["Jan 2026"]);
    expect(minor.map((t) => t.date)).toEqual(["2026-01-05", "2026-01-12", "2026-01-19", "2026-01-26"]);
    expect(minor.map((t) => t.label)).toEqual(["W2", "W3", "W4", "W5"]);
  });

  it("adds dates to week labels at week zoom", () => {
    const scale = new Scale({ start: "2026-01-01", end: "2026-02-01" }, "week");
    expect(ticks(scale, "week").minor[0]?.label).toBe("W2 · 5 Jan");
  });

  it("numbers ISO weeks across year boundaries", () => {
    expect(isoWeek("2026-01-01")).toBe(1);
    expect(isoWeek("2026-10-26")).toBe(44);
    expect(isoWeek("2026-12-31")).toBe(53);
    expect(isoWeek("2027-01-04")).toBe(1);
    expect(isoWeek("2027-01-03")).toBe(53);
  });

  it("formats short dates and alternates bands", () => {
    expect(shortDate("2026-11-02")).toBe("2 Nov");
    const scale = new Scale({ start: "2026-01-01", end: "2026-04-01" }, "month");
    expect(bands(ticks(scale, "month").major, scale.width).map((b) => [b.width, b.shaded])).toEqual([
      [310, false],
      [280, true],
      [310, false],
    ]);
  });
});
