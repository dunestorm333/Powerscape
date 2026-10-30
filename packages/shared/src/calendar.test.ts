import { describe, expect, it } from "vitest";
import { addDays, createWorkingCalendar, daysBetween, isValidDate, isValidDateTime, predictEndDate, shiftDateTime, snapToMondayOrFriday } from "./calendar.js";

// 2026-01-05 is a Monday.
const cal = createWorkingCalendar();

describe("date helpers", () => {
  it("validates ISO dates", () => {
    expect(isValidDate("2026-01-05")).toBe(true);
    expect(isValidDate("2026-02-30")).toBe(false);
    expect(isValidDate("2026-1-5")).toBe(false);
    expect(isValidDate("nope")).toBe(false);
  });

  it("adds and diffs calendar days across month and year ends", () => {
    expect(addDays("2025-12-30", 3)).toBe("2026-01-02");
    expect(daysBetween("2026-01-05", "2026-02-05")).toBe(31);
    expect(daysBetween("2026-02-05", "2026-01-05")).toBe(-31);
  });
});

describe("working calendar", () => {
  it("skips weekends when adding working days", () => {
    expect(cal.addWorkingDays("2026-01-05", 4)).toBe("2026-01-09");
    expect(cal.addWorkingDays("2026-01-09", 1)).toBe("2026-01-12");
    expect(cal.addWorkingDays("2026-01-12", -1)).toBe("2026-01-09");
    expect(cal.addWorkingDays("2026-01-10", 0)).toBe("2026-01-10");
  });

  it("counts working days in (a, b]", () => {
    expect(cal.workingDaysBetween("2026-01-05", "2026-01-09")).toBe(4);
    expect(cal.workingDaysBetween("2026-01-09", "2026-01-12")).toBe(1);
    expect(cal.workingDaysBetween("2026-01-12", "2026-01-09")).toBe(-1);
    expect(cal.workingDaysBetween("2026-01-05", "2026-01-05")).toBe(0);
  });

  it("round-trips duration for projects starting on a working day", () => {
    const n = cal.workingDaysBetween("2026-01-05", "2026-02-20");
    expect(cal.addWorkingDays("2026-01-05", n)).toBe("2026-02-20");
  });

  it("supports custom working weeks", () => {
    const sunToThu = createWorkingCalendar({ workingWeekdays: [0, 1, 2, 3, 4] });
    expect(sunToThu.addWorkingDays("2026-01-08", 1)).toBe("2026-01-11");
    expect(() => createWorkingCalendar({ workingWeekdays: [] })).toThrow();
  });

  it("predicts end dates from estimated hours", () => {
    expect(predictEndDate("2026-01-05", 0, cal)).toBe("2026-01-05");
    expect(predictEndDate("2026-01-05", 8, cal)).toBe("2026-01-05");
    expect(predictEndDate("2026-01-05", 9, cal)).toBe("2026-01-06");
    expect(predictEndDate("2026-01-08", 24, cal)).toBe("2026-01-12");
  });
});

describe("local date and time", () => {
  it("validates YYYY-MM-DDTHH:mm", () => {
    expect(isValidDateTime("2026-01-05T09:00")).toBe(true);
    expect(isValidDateTime("2026-01-05T24:00")).toBe(false);
    expect(isValidDateTime("2026-01-05T09:60")).toBe(false);
    expect(isValidDateTime("2026-01-05 09:00")).toBe(false);
    expect(isValidDateTime("2026-02-30T09:00")).toBe(false);
  });

  it("shifts by working days keeping the time of day", () => {
    expect(shiftDateTime("2026-01-09T16:45", 1, cal)).toBe("2026-01-12T16:45");
    expect(shiftDateTime("2026-01-12T08:00", -1, cal)).toBe("2026-01-09T08:00");
    expect(shiftDateTime("2026-01-12T08:00", 0, cal)).toBe("2026-01-12T08:00");
  });
});

describe("reminders landing on a weekend", () => {
  // 2026-01-09 is a Friday; a seven-day week lets a shift land on Saturday or Sunday.
  const sevenDays = createWorkingCalendar({ workingWeekdays: [0, 1, 2, 3, 4, 5, 6] });

  it("snaps a Saturday to the Friday before and a Sunday to the Monday after", () => {
    expect(snapToMondayOrFriday("2026-01-10")).toBe("2026-01-09");
    expect(snapToMondayOrFriday("2026-01-11")).toBe("2026-01-12");
    expect(snapToMondayOrFriday("2026-01-12")).toBe("2026-01-12");
    expect(snapToMondayOrFriday("2026-01-07")).toBe("2026-01-07");
  });

  it("applies when a moved reminder lands on a weekend, keeping its time", () => {
    expect(shiftDateTime("2026-01-09T16:45", 1, sevenDays)).toBe("2026-01-09T16:45");
    expect(shiftDateTime("2026-01-09T16:45", 2, sevenDays)).toBe("2026-01-12T16:45");
    expect(shiftDateTime("2026-01-12T08:00", -1, sevenDays)).toBe("2026-01-12T08:00"); // Sunday -> Monday
    expect(shiftDateTime("2026-01-12T08:00", -2, sevenDays)).toBe("2026-01-09T08:00"); // Saturday -> Friday
  });

  it("leaves weekday landings alone", () => {
    expect(shiftDateTime("2026-01-07T09:00", 2, cal)).toBe("2026-01-09T09:00");
  });
});
