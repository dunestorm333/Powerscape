import { describe, expect, it } from "vitest";
import { createWorkingCalendar } from "./calendar.js";
import {
  DEFAULT_SLA_DAYS,
  effectiveDeadline,
  isSlaMet,
  slaClockStart,
  slaDueDate,
  slaStatus,
  type SlaStatusInput,
} from "./eisenhower.js";

// 2026-01-05 is a Monday.
const cal = createWorkingCalendar();

describe("presets", () => {
  it("ships the spec's working-day targets", () => {
    expect(DEFAULT_SLA_DAYS).toEqual({ do: 1, delegate: 3, schedule: 10, eliminate: 20 });
  });
});

describe("slaDueDate", () => {
  it("adds working days", () => {
    expect(slaDueDate("2026-01-05T09:00:00.000Z", 1, cal)).toBe("2026-01-06");
    expect(slaDueDate("2026-01-05T09:00:00.000Z", 10, cal)).toBe("2026-01-19");
  });

  it("skips the weekend", () => {
    expect(slaDueDate("2026-01-09T16:00:00.000Z", 1, cal)).toBe("2026-01-12"); // Fri -> Mon
    expect(slaDueDate("2026-01-09T16:00:00.000Z", 3, cal)).toBe("2026-01-14");
  });

  it("starting on a weekend counts from the next working day", () => {
    expect(slaDueDate("2026-01-10T10:00:00.000Z", 1, cal)).toBe("2026-01-12"); // Sat -> Mon
  });

  it("restarting with a new quadrant gives the new target from that moment", () => {
    const reclassified = "2026-01-08T10:00:00.000Z";
    expect(slaDueDate(reclassified, DEFAULT_SLA_DAYS.schedule, cal)).toBe("2026-01-22");
    expect(slaDueDate(reclassified, DEFAULT_SLA_DAYS.do, cal)).toBe("2026-01-09");
  });
});

describe("slaClockStart", () => {
  const base = {
    quadrantSetAt: "2026-01-06T10:00:00.000Z",
    phaseStartDate: "2026-01-05",
    phaseUnblockedAt: null,
    phaseBlocked: false,
  };

  it("is the classification time when nothing defers it", () => {
    expect(slaClockStart(base)).toBe("2026-01-06T10:00:00.000Z");
  });

  it("waits for the phase start date", () => {
    expect(slaClockStart({ ...base, phaseStartDate: "2026-01-12" })).toBe("2026-01-12T00:00:00.000Z");
  });

  it("waits for the phase to be unblocked", () => {
    expect(slaClockStart({ ...base, phaseUnblockedAt: "2026-01-09T08:00:00.000Z" })).toBe("2026-01-09T08:00:00.000Z");
  });

  it("takes the latest of all three", () => {
    expect(
      slaClockStart({ ...base, phaseStartDate: "2026-01-20", phaseUnblockedAt: "2026-01-09T08:00:00.000Z" }),
    ).toBe("2026-01-20T00:00:00.000Z");
  });

  it("does not run while the phase is blocked", () => {
    expect(slaClockStart({ ...base, phaseBlocked: true })).toBeNull();
  });
});

describe("slaStatus", () => {
  function status(days: number, started: string, today: string, extra: Partial<SlaStatusInput> = {}) {
    const due = slaDueDate(started, days, cal);
    return slaStatus(
      { slaStartedAt: started, slaDueDate: due, slaDays: days, completed: null, today, ...extra },
      cal,
    );
  }

  const monday = "2026-01-05T09:00:00.000Z";

  it("Do (1 day): on track the day it starts, at risk on the due date, breached after", () => {
    expect(status(1, monday, "2026-01-05")).toBe("on_track");
    expect(status(1, monday, "2026-01-06")).toBe("at_risk");
    expect(status(1, monday, "2026-01-07")).toBe("breached");
  });

  it("Delegate (3 days): at risk only on the due date (1 of 3 left is above 25%)", () => {
    expect(status(3, monday, "2026-01-05")).toBe("on_track");
    expect(status(3, monday, "2026-01-07")).toBe("on_track");
    expect(status(3, monday, "2026-01-08")).toBe("at_risk");
    expect(status(3, monday, "2026-01-09")).toBe("breached");
  });

  it("Schedule (10 days): at risk once 2.5 days or fewer remain", () => {
    // due 2026-01-19
    expect(status(10, monday, "2026-01-14")).toBe("on_track"); // 3 left
    expect(status(10, monday, "2026-01-15")).toBe("at_risk"); // 2 left
    expect(status(10, monday, "2026-01-19")).toBe("at_risk"); // due date
    expect(status(10, monday, "2026-01-20")).toBe("breached");
  });

  it("Eliminate (20 days): at risk once 5 working days remain", () => {
    // due 2026-02-02
    expect(status(20, monday, "2026-01-23")).toBe("on_track"); // 6 left
    expect(status(20, monday, "2026-01-26")).toBe("at_risk"); // 5 left
  });

  it("counts weekends as non-working when checking the remainder", () => {
    // Do started Friday: due Monday. On Saturday 1 working day remains.
    expect(status(1, "2026-01-09T10:00:00.000Z", "2026-01-10")).toBe("on_track");
    expect(status(1, "2026-01-09T10:00:00.000Z", "2026-01-12")).toBe("at_risk");
  });

  it("done tasks are met or missed", () => {
    expect(status(1, monday, "2026-01-30", { completed: { slaMet: true } })).toBe("met");
    expect(status(1, monday, "2026-01-30", { completed: { slaMet: false } })).toBe("missed");
  });

  it("is not_started with no clock or a start date still in the future", () => {
    expect(
      slaStatus({ slaStartedAt: null, slaDueDate: null, slaDays: 3, completed: null, today: "2026-01-05" }, cal),
    ).toBe("not_started");
    expect(status(3, "2026-01-12T00:00:00.000Z", "2026-01-08")).toBe("not_started");
    expect(status(3, "2026-01-12T00:00:00.000Z", "2026-01-12")).toBe("on_track");
  });
});

describe("isSlaMet", () => {
  it("is met on or before the due date and missed after", () => {
    expect(isSlaMet("2026-01-06T23:59:00.000Z", "2026-01-06")).toBe(true);
    expect(isSlaMet("2026-01-05T08:00:00.000Z", "2026-01-06")).toBe(true);
    expect(isSlaMet("2026-01-07T00:01:00.000Z", "2026-01-06")).toBe(false);
  });
});

describe("effectiveDeadline", () => {
  it("is the earlier of the SLA due date and the task due date", () => {
    expect(effectiveDeadline("2026-01-20", "2026-01-10")).toBe("2026-01-10");
    expect(effectiveDeadline("2026-01-08", "2026-01-10")).toBe("2026-01-08");
    expect(effectiveDeadline("2026-01-08", null)).toBe("2026-01-08");
  });
});
