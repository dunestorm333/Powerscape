import { describe, expect, it } from "vitest";
import { computeRange, Scale, ticks } from "./timelineScale";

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

  it("puts minor ticks on Mondays at month zoom", () => {
    const scale = new Scale({ start: "2026-01-01", end: "2026-02-01" }, "month");
    const { major, minor } = ticks(scale, "month");
    expect(major.map((t) => t.label)).toEqual(["Jan 2026"]);
    expect(minor.map((t) => t.date)).toEqual(["2026-01-05", "2026-01-12", "2026-01-19", "2026-01-26"]);
  });
});
