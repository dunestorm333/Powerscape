import { describe, expect, it } from "vitest";
import { BAR_H, BAR_Y, BLOCK_PAD, blockHeight, layoutRows, PHASE_ROW_H, PHASES_PAD, phaseGeometry, phaseLineTop, ROW_H, scheduledPhases, SUMMARY_LINES } from "./timelineRows";
import { Scale } from "./timelineScale";

describe("layoutRows", () => {
  it("stacks collapsed rows at ROW_H", () => {
    const l = layoutRows([1, 2, 3], () => null);
    expect(l.rows.map((r) => r.top)).toEqual([0, ROW_H, 2 * ROW_H]);
    expect(l.height).toBe(3 * ROW_H);
    expect(l.byId.get(2)).toMatchObject({ index: 1, barTop: ROW_H + BAR_Y, barCenter: ROW_H + ROW_H / 2, lines: 0 });
    expect(BAR_Y * 2 + BAR_H).toBe(ROW_H);
  });

  it("grows an expanded row by its phase lines and pushes later rows down", () => {
    const l = layoutRows([1, 2, 3], (id) => (id === 2 ? 3 : null));
    const expanded = ROW_H + 3 * PHASE_ROW_H + PHASES_PAD;
    expect(l.byId.get(2)).toMatchObject({ top: ROW_H, height: expanded, phasesTop: 2 * ROW_H, lines: 3 });
    expect(l.byId.get(3)!.top).toBe(ROW_H + expanded);
    expect(l.byId.get(3)!.barCenter).toBe(ROW_H + expanded + ROW_H / 2);
    expect(l.height).toBe(3 * ROW_H + 3 * PHASE_ROW_H + PHASES_PAD);
    expect(phaseLineTop(l.byId.get(2)!, 2)).toBe(2 * ROW_H + 2 * PHASE_ROW_H);
  });

  it("keeps room for the label summary when there are few or no phases", () => {
    for (const n of [0, 1]) {
      const l = layoutRows([1], () => n);
      expect(l.rows[0]!.lines).toBe(SUMMARY_LINES);
      expect(l.height).toBe(ROW_H + SUMMARY_LINES * PHASE_ROW_H + PHASES_PAD);
    }
  });
});

describe("phaseGeometry", () => {
  const scale = new Scale({ start: "2026-01-01", end: "2026-03-01" }, "week"); // 32 px/day

  it("spans the phase's start to its end, inclusive", () => {
    expect(phaseGeometry(scale, { startDate: "2026-01-05", endDate: "2026-01-09" })).toEqual({ x: 4 * 32, width: 5 * 32 });
  });

  it("never draws a negative width", () => {
    expect(phaseGeometry(scale, { startDate: "2026-01-05", endDate: "2026-01-02" })).toEqual({ x: 128, width: 32 });
  });
});

describe("blockHeight", () => {
  it("is the bar height collapsed and covers the phase lines when expanded", () => {
    const l = layoutRows([1, 2], (id) => (id === 2 ? 3 : null));
    expect(blockHeight(l.byId.get(1)!)).toBe(BAR_H);
    const row = l.byId.get(2)!;
    expect(blockHeight(row)).toBe(BAR_H + BAR_Y + 3 * PHASE_ROW_H + BLOCK_PAD);
    expect(row.barTop + blockHeight(row)).toBeLessThanOrEqual(row.top + row.height);
    expect(blockHeight(layoutRows([2], () => null).rows[0]!)).toBe(BAR_H);
  });
});

describe("scheduledPhases", () => {
  it("keeps only phases with both dates, in order", () => {
    const phases = [
      { id: 1, startDate: "2030-01-07", endDate: "2030-01-18" },
      { id: 2, startDate: null, endDate: null },
      { id: 3, startDate: "2030-01-21", endDate: null },
      { id: 4, startDate: "2030-01-21", endDate: "2030-01-25" },
    ];
    expect(scheduledPhases(phases).map((p) => p.id)).toEqual([1, 4]);
    expect(scheduledPhases([])).toEqual([]);
  });
});
