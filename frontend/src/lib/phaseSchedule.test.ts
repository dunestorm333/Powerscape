import { defaultCalendar as cal } from "@powerscape/shared";
import { describe, expect, it } from "vitest";
import { calendarMonths, changedRows, compactRows, expandRows, neededProjectEnd, phasesOnDay, pinDay, rowErrors, shiftRows, workingDaysOf, type ScheduleRow } from "./phaseSchedule";

// 2026-11-02 is a Monday.
const rows: ScheduleRow[] = [
  { id: 1, name: "Research", startDate: "2026-11-02", endDate: "2026-11-06" },
  { id: 2, name: "Design", startDate: "2026-11-09", endDate: "2026-11-20" },
  { id: 3, name: "Build", startDate: "2026-11-23", endDate: "2026-11-27" },
];
const project = { startDate: "2026-11-02", predictedEndDate: "2026-12-31" };

describe("schedule rows", () => {
  it("lists only the rows whose dates changed", () => {
    const draft = rows.map((r) => (r.id === 2 ? { ...r, endDate: "2026-11-24" } : r));
    expect(changedRows(rows, draft)).toEqual([{ id: 2, startDate: "2026-11-09", endDate: "2026-11-24" }]);
    expect(changedRows(rows, rows)).toEqual([]);
  });

  it("counts working days with both ends", () => {
    expect(workingDaysOf(rows[0]!, cal)).toBe(5);
    expect(workingDaysOf(rows[1]!, cal)).toBe(10);
  });

  it("flags inverted ranges and dates outside the project", () => {
    const bad: ScheduleRow[] = [
      { id: 1, name: "a", startDate: "2026-11-10", endDate: "2026-11-09" },
      { id: 2, name: "b", startDate: "2026-10-30", endDate: "2026-11-05" },
      { id: 3, name: "c", startDate: "2026-12-28", endDate: "2027-01-05" },
      { id: 4, name: "d", startDate: "2026-11-02", endDate: "2026-12-31" },
    ];
    const errors = rowErrors(bad, project);
    expect([...errors.keys()]).toEqual([1, 2]);
    expect(errors.get(2)).toMatch(/before the project/);
    expect(errors.has(3)).toBe(false); // ending after the project is allowed: saving extends it
  });

  it("reports the end the project needs only when a phase ends after it, and adds trailing months", () => {
    const late: ScheduleRow[] = [{ id: 1, name: "a", startDate: "2026-11-10", endDate: "2027-01-05" }];
    expect(neededProjectEnd(late, project)).toBe("2027-01-05");
    expect(neededProjectEnd(rows, project)).toBeNull();
    expect(calendarMonths(rows, { startDate: "2026-11-02", predictedEndDate: "2026-11-30" }, 2)).toEqual(["2026-11-01", "2026-12-01", "2027-01-01"]);
    expect(calendarMonths(rows, project, 0, 2)).toEqual(["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"]);
  });

  it("pinning a start past the end drags the end along, and moves on to the end", () => {
    const r = rows[0]!;
    expect(pinDay(r, "start", "2026-11-04")).toEqual({ row: { ...r, startDate: "2026-11-04" }, next: "end" });
    expect(pinDay(r, "start", "2026-11-10")).toEqual({ row: { ...r, startDate: "2026-11-10", endDate: "2026-11-10" }, next: "end" });
  });

  it("pinning an end before the start drags the start back", () => {
    const r = rows[1]!;
    expect(pinDay(r, "end", "2026-11-25").row).toMatchObject({ startDate: "2026-11-09", endDate: "2026-11-25" });
    expect(pinDay(r, "end", "2026-11-05").row).toMatchObject({ startDate: "2026-11-05", endDate: "2026-11-05" });
  });

  it("spans the months of the project and of phases outside it", () => {
    expect(calendarMonths(rows, { startDate: "2026-11-02", predictedEndDate: "2027-01-15" })).toEqual(["2026-11-01", "2026-12-01", "2027-01-01"]);
    const early = [{ id: 9, name: "x", startDate: "2026-09-28", endDate: "2026-11-02" }];
    expect(calendarMonths(early, { startDate: "2026-11-02", predictedEndDate: "2026-11-30" })).toEqual(["2026-09-01", "2026-10-01", "2026-11-01"]);
  });

  it("lists the phases covering a day", () => {
    expect(phasesOnDay(rows, "2026-11-06").map((r) => r.id)).toEqual([1]);
    expect(phasesOnDay(rows, "2026-11-07")).toEqual([]);
    expect(phasesOnDay([...rows, { id: 4, name: "Overlap", startDate: "2026-11-10", endDate: "2026-11-11" }], "2026-11-10").map((r) => r.id)).toEqual([2, 4]);
  });

  it("compacts phases back-to-back, the first keeping its start and each keeping its length", () => {
    const gappy: ScheduleRow[] = [
      { id: 1, name: "a", startDate: "2026-11-02", endDate: "2026-11-06" },
      { id: 2, name: "b", startDate: "2026-11-16", endDate: "2026-11-27" },
      { id: 3, name: "c", startDate: "2026-12-14", endDate: "2026-12-14" },
    ];
    expect(compactRows(gappy, cal).map((r) => [r.startDate, r.endDate])).toEqual([
      ["2026-11-02", "2026-11-06"],
      ["2026-11-09", "2026-11-20"],
      ["2026-11-23", "2026-11-23"],
    ]);
    expect(compactRows(gappy, cal).map((r) => workingDaysOf(r, cal))).toEqual(gappy.map((r) => workingDaysOf(r, cal)));
  });

  it("pulls overlapping phases apart too, and leaves a compact schedule unchanged", () => {
    expect(compactRows(rows, cal)).toEqual(rows);
    const overlap: ScheduleRow[] = [rows[0]!, { id: 2, name: "b", startDate: "2026-11-04", endDate: "2026-11-10" }];
    expect(compactRows(overlap, cal)[1]).toMatchObject({ startDate: "2026-11-09", endDate: "2026-11-13" });
  });

  it("expands the phases into equal calendar-day blocks from the project's start to its end", () => {
    const expanded = expandRows(rows, project);
    // 60 calendar days (2 Nov–31 Dec) over 3 phases is 20 each, weekends included.
    expect(expanded.map((r) => [r.startDate, r.endDate])).toEqual([
      ["2026-11-02", "2026-11-21"],
      ["2026-11-22", "2026-12-11"],
      ["2026-12-12", "2026-12-31"],
    ]);
    expect(expanded.map((r) => r.name)).toEqual(rows.map((r) => r.name));
    expect(rows[0]).toEqual({ id: 1, name: "Research", startDate: "2026-11-02", endDate: "2026-11-06" });
  });

  it("gives the spare day to the earlier phases when the span doesn't divide evenly", () => {
    const ten: ScheduleRow[] = [
      { id: 1, name: "a", startDate: "2026-11-02", endDate: "2026-11-03" },
      { id: 2, name: "b", startDate: "2026-11-04", endDate: "2026-11-05" },
      { id: 3, name: "c", startDate: "2026-11-06", endDate: "2026-11-06" },
    ];
    expect(expandRows(ten, { startDate: "2026-11-02", predictedEndDate: "2026-11-11" }).map((r) => [r.startDate, r.endDate])).toEqual([
      ["2026-11-02", "2026-11-05"],
      ["2026-11-06", "2026-11-08"],
      ["2026-11-09", "2026-11-11"],
    ]);
  });

  it("stretches a lone phase over the whole project and leaves no phases alone", () => {
    expect(expandRows([rows[0]!], project)[0]).toMatchObject({ startDate: "2026-11-02", endDate: "2026-12-31" });
    expect(expandRows([], project)).toEqual([]);
  });

  it("gives every phase one day and runs past the project when there are more phases than days", () => {
    const many: ScheduleRow[] = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, name: `${i + 1}`, startDate: "2026-11-02", endDate: "2026-11-02" }));
    expect(expandRows(many, { startDate: "2026-11-02", predictedEndDate: "2026-11-04" }).map((r) => [r.startDate, r.endDate])).toEqual([
      ["2026-11-02", "2026-11-02"],
      ["2026-11-03", "2026-11-03"],
      ["2026-11-04", "2026-11-04"],
      ["2026-11-05", "2026-11-05"],
      ["2026-11-06", "2026-11-06"],
    ]);
  });

  it("shifts the phases with the project, weekends skipped, and leaves them put for zero days", () => {
    expect(shiftRows(rows, 2, cal).map((r) => [r.startDate, r.endDate])).toEqual([
      ["2026-11-04", "2026-11-10"],
      ["2026-11-11", "2026-11-24"],
      ["2026-11-25", "2026-12-01"],
    ]);
    expect(shiftRows(rows, 0, cal)).toEqual(rows);
    expect(shiftRows(rows, 0, cal)).not.toBe(rows);
  });
});
