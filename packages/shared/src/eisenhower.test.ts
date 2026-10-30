import { describe, expect, it } from "vitest";
import { todayInZone } from "./calendar.js";
import { DEFAULT_QUADRANT, QUADRANTS, dueStatus } from "./eisenhower.js";

describe("quadrants", () => {
  it("has Backlog instead of Schedule, and Backlog is the default", () => {
    expect(QUADRANTS).toEqual(["do", "backlog", "delegate", "eliminate"]);
    expect(DEFAULT_QUADRANT).toBe("backlog");
  });
});

describe("dueStatus", () => {
  const base = { dueDate: "2026-01-10", done: false };
  it("is due today on the due date", () => {
    expect(dueStatus({ ...base, today: "2026-01-10" })).toBe("due_today");
  });
  it("is overdue once the date has passed", () => {
    expect(dueStatus({ ...base, today: "2026-01-11" })).toBe("overdue");
    expect(dueStatus({ ...base, today: "2026-02-01" })).toBe("overdue");
  });
  it("shows nothing before the due date", () => {
    expect(dueStatus({ ...base, today: "2026-01-09" })).toBeNull();
  });
  it("shows nothing for done or undated tasks", () => {
    expect(dueStatus({ ...base, done: true, today: "2026-01-20" })).toBeNull();
    expect(dueStatus({ dueDate: null, done: false, today: "2026-01-20" })).toBeNull();
  });
});

describe("todayInZone", () => {
  it("follows the zone across the date boundary", () => {
    const now = new Date("2026-01-10T23:30:00.000Z");
    expect(todayInZone("UTC", now)).toBe("2026-01-10");
    expect(todayInZone("Pacific/Auckland", now)).toBe("2026-01-11");
    expect(todayInZone("America/Los_Angeles", now)).toBe("2026-01-10");
  });
  it("falls back to UTC for an unknown zone", () => {
    expect(todayInZone("Not/AZone", new Date("2026-01-10T23:30:00.000Z"))).toBe("2026-01-10");
  });
});
