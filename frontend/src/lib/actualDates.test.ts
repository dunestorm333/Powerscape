import { describe, expect, it } from "vitest";
import { earlyDates, isOverdue, scheduleState } from "./actualDates";

const plan = ["2026-03-01", "2026-03-31"] as const;
const project = (status: "planning" | "active" | "completed" | "archived", actualStartDate: string | null, actualEndDate: string | null) => ({
  status,
  actualStartDate,
  actualEndDate,
});

describe("earlyDates", () => {
  it("keeps the planned dates for a project on schedule or not started", () => {
    expect(earlyDates(project("planning", null, null), ...plan)).toEqual({ start: null, end: null });
    expect(earlyDates(project("active", "2026-03-01", null), ...plan)).toEqual({ start: null, end: null });
    expect(earlyDates(project("completed", "2026-03-01", "2026-03-31"), ...plan)).toEqual({ start: null, end: null });
  });

  it("draws an early start from the day it was started", () => {
    expect(earlyDates(project("active", "2026-02-20", null), ...plan)).toEqual({ start: "2026-02-20", end: null });
    expect(earlyDates(project("completed", "2026-02-20", "2026-03-31"), ...plan)).toEqual({ start: "2026-02-20", end: null });
  });

  it("draws an early finish up to the day it was completed", () => {
    expect(earlyDates(project("completed", null, "2026-03-20"), ...plan)).toEqual({ start: null, end: "2026-03-20" });
  });

  it("ignores late starts and finishes", () => {
    expect(earlyDates(project("completed", "2026-03-05", "2026-04-10"), ...plan)).toEqual({ start: null, end: null });
  });

  it("only uses dates that match the status", () => {
    expect(earlyDates(project("planning", "2026-02-20", null), ...plan)).toEqual({ start: null, end: null });
    expect(earlyDates(project("active", null, "2026-03-20"), ...plan)).toEqual({ start: null, end: null });
    expect(earlyDates(project("archived", "2026-02-20", "2026-03-20"), ...plan)).toEqual({ start: null, end: null });
  });

  it("keeps at least the first day of a bar moved past its finish", () => {
    expect(earlyDates(project("completed", null, "2026-02-10"), ...plan)).toEqual({ start: null, end: "2026-03-01" });
  });
});

describe("isOverdue", () => {
  it("is a Planning or Active project not completed by its planned end", () => {
    expect(isOverdue({ status: "active" }, "2026-03-31", "2026-04-02")).toBe(true);
    expect(isOverdue({ status: "planning" }, "2026-03-31", "2026-04-02")).toBe(true);
    expect(isOverdue({ status: "active" }, "2026-03-31", "2026-03-31")).toBe(false);
    expect(isOverdue({ status: "completed" }, "2026-03-31", "2026-04-02")).toBe(false);
    expect(isOverdue({ status: "archived" }, "2026-03-31", "2026-04-02")).toBe(false);
  });
});

describe("scheduleState", () => {
  const p = (status: "planning" | "active" | "completed" | "archived", actualEndDate: string | null = null) => ({
    status,
    predictedEndDate: "2026-03-31",
    actualEndDate,
  });

  it("is on target until the planned end passes, then overrunning while open", () => {
    expect(scheduleState(p("planning"), "2026-03-31")).toBe("on-target");
    expect(scheduleState(p("active"), "2026-03-15")).toBe("on-target");
    expect(scheduleState(p("active"), "2026-04-01")).toBe("overrunning");
    expect(scheduleState(p("planning"), "2026-04-01")).toBe("overrunning");
  });

  it("goes by the completion day once completed", () => {
    expect(scheduleState(p("completed", "2026-03-20"), "2026-05-01")).toBe("completed-early");
    expect(scheduleState(p("completed", "2026-03-31"), "2026-05-01")).toBe("on-target");
    expect(scheduleState(p("completed", "2026-04-10"), "2026-05-01")).toBe("completed-late");
  });

  it("has none for an archived project", () => {
    expect(scheduleState(p("archived"), "2026-04-01")).toBeNull();
  });
});
