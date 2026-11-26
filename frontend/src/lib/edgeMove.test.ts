import { describe, expect, it } from "vitest";
import { createWorkingCalendar } from "@powerscape/shared";
import { edgeRange } from "./edgeMove";

const cal = createWorkingCalendar();

describe("dragging a bar's edge", () => {
  it("moves only the dragged edge", () => {
    // 2030-01-07 is a Monday; 2030-01-11 the Friday of that week.
    expect(edgeRange("2030-01-07", "2030-01-11", "end", 2, cal)).toEqual({ start: "2030-01-07", end: "2030-01-14" });
    expect(edgeRange("2030-01-07", "2030-01-11", "start", -1, cal)).toEqual({ start: "2030-01-04", end: "2030-01-11" });
  });

  it("stops the dragged edge at the other one", () => {
    expect(edgeRange("2030-01-07", "2030-01-11", "start", 10, cal)).toEqual({ start: "2030-01-11", end: "2030-01-11" });
    expect(edgeRange("2030-01-07", "2030-01-11", "end", -10, cal)).toEqual({ start: "2030-01-07", end: "2030-01-07" });
  });
});
