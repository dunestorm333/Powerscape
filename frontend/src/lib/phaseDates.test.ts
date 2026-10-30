import { defaultCalendar } from "@powerscape/shared";
import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { dateChanges, dragDates, earliestStartOf, lastPhaseEnd, newPhaseDates } from "./phaseDates";

describe("phase dates", () => {
  it("offers a new phase the working day after the last one ends, for 10 working days", () => {
    // Fri 6 Nov -> starts Mon 9 Nov, ends Fri 20 Nov.
    expect(newPhaseDates("2026-11-06", "2026-11-02", defaultCalendar)).toEqual({ startDate: "2026-11-09", endDate: "2026-11-20" });
  });

  it("starts the first phase with the project", () => {
    expect(newPhaseDates(null, "2026-11-02", defaultCalendar)).toEqual({ startDate: "2026-11-02", endDate: "2026-11-13" });
  });

  it("finds the last phase end, ignoring phases without dates", () => {
    expect(lastPhaseEnd([{ endDate: "2026-11-06" }, { endDate: null }, { endDate: "2026-11-20" }])).toBe("2026-11-20");
    expect(lastPhaseEnd([{ endDate: null }])).toBeNull();
  });

  it("sends only the dates that changed", () => {
    const phase = { startDate: "2026-11-02", endDate: "2026-11-13" };
    expect(dateChanges(phase, { start: "2026-11-02", end: "2026-11-20" })).toEqual({ endDate: "2026-11-20" });
    expect(dateChanges(phase, { start: "2026-11-09", end: "2026-11-13" })).toEqual({ startDate: "2026-11-09" });
    expect(dateChanges(phase, { start: "2026-11-09", end: "2026-11-20" })).toEqual({ startDate: "2026-11-09", endDate: "2026-11-20" });
    expect(dateChanges(phase, { start: "2026-11-02", end: "2026-11-13" })).toBeNull();
  });

  it("reads the earliest start from a 409", () => {
    expect(earliestStartOf(new ApiError(409, "no", { earliestStart: "2026-11-16" }))).toBe("2026-11-16");
    expect(earliestStartOf(new ApiError(400, "no", { earliestStart: "2026-11-16" }))).toBeNull();
    expect(earliestStartOf(new ApiError(409, "no"))).toBeNull();
    expect(earliestStartOf(new Error("x"))).toBeNull();
  });

  it("drags a phase block by whole days, keeping its length", () => {
    expect(dragDates({ startDate: "2026-11-02", endDate: "2026-11-13" }, 7)).toEqual({ startDate: "2026-11-09", endDate: "2026-11-20" });
    expect(dragDates({ startDate: "2026-11-02", endDate: "2026-11-13" }, -3)).toEqual({ startDate: "2026-10-30", endDate: "2026-11-10" });
  });
});
