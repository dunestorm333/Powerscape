import { describe, expect, it } from "vitest";
import { nowInZone, todayInZone } from "./calendar.js";
import { DEFAULT_QUADRANT, QUADRANTS, dueStatus } from "./eisenhower.js";

describe("quadrants", () => {
  it("has Backlog instead of Schedule, and Backlog is the default", () => {
    expect(QUADRANTS).toEqual(["do", "backlog", "delegate", "eliminate"]);
    expect(DEFAULT_QUADRANT).toBe("backlog");
  });
});

describe("dueStatus", () => {
  const base = { reminderAt: "2026-01-10T09:00", done: false };
  it("is due today on the reminder's day, before its time", () => {
    expect(dueStatus({ ...base, now: "2026-01-10T00:00" })).toBe("due_today");
    expect(dueStatus({ ...base, now: "2026-01-10T08:59" })).toBe("due_today");
  });
  it("is overdue once the reminder time has been reached", () => {
    expect(dueStatus({ ...base, now: "2026-01-10T09:00" })).toBe("overdue");
    expect(dueStatus({ ...base, now: "2026-01-10T23:59" })).toBe("overdue");
    expect(dueStatus({ ...base, now: "2026-02-01T00:00" })).toBe("overdue");
  });
  it("shows nothing before the reminder's day", () => {
    expect(dueStatus({ ...base, now: "2026-01-09T23:59" })).toBeNull();
  });
  it("shows nothing for done tasks or tasks without a reminder", () => {
    expect(dueStatus({ ...base, done: true, now: "2026-01-20T09:00" })).toBeNull();
    expect(dueStatus({ reminderAt: null, done: false, now: "2026-01-20T09:00" })).toBeNull();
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

describe("nowInZone", () => {
  it("gives the date and minute in the zone, across the date boundary", () => {
    const now = new Date("2026-01-10T23:30:00.000Z");
    expect(nowInZone("UTC", now)).toBe("2026-01-10T23:30");
    expect(nowInZone("Pacific/Auckland", now)).toBe("2026-01-11T12:30");
    expect(nowInZone("America/Los_Angeles", now)).toBe("2026-01-10T15:30");
  });
  it("shows midnight as 00:00 and falls back to UTC for an unknown zone", () => {
    expect(nowInZone("UTC", new Date("2026-01-11T00:05:00.000Z"))).toBe("2026-01-11T00:05");
    expect(nowInZone("Not/AZone", new Date("2026-01-10T23:30:00.000Z"))).toBe("2026-01-10T23:30");
  });
});
