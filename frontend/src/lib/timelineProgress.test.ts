import { defaultCalendar as cal, progressOf } from "@powerscape/shared";
import { describe, expect, it } from "vitest";
import { fillWidth, progressFraction, progressText, scheduleStatus } from "./timelineProgress";

describe("progress fill", () => {
  it("fills to done ÷ total, with no fill for an empty project or phase", () => {
    expect(fillWidth(200, progressOf(5, 10))).toBe(100);
    expect(fillWidth(200, progressOf(1, 3))).toBeCloseTo(66.667, 2);
    expect(fillWidth(200, progressOf(0, 4))).toBe(0);
    expect(fillWidth(200, progressOf(4, 4))).toBe(200);
    expect(fillWidth(200, progressOf(0, 0))).toBe(0);
    expect(progressFraction(progressOf(0, 0))).toBeNull();
  });

  it("describes progress as text", () => {
    expect(progressText(progressOf(5, 12))).toBe("42% complete, 5 of 12 tasks");
    expect(progressText(progressOf(1, 1))).toBe("100% complete, 1 of 1 task");
    expect(progressText(progressOf(0, 0))).toBe("No tasks");
  });
});

describe("scheduleStatus", () => {
  // Mon 5 Jan – Fri 16 Jan 2026: 9 working days between start and end.
  const range = { startDate: "2026-01-05", endDate: "2026-01-16" };

  it("is behind when the done share is below the elapsed working-day share, and says why", () => {
    const s = scheduleStatus(range, progressOf(3, 10), "2026-01-12", cal); // 5/9 elapsed
    expect(s.behind).toBe(true);
    expect(s.elapsed).toBeCloseTo(5 / 9);
    expect(s.reason).toBe("30% done, 56% of the time elapsed");
  });

  it("is not behind when done keeps pace with time", () => {
    expect(scheduleStatus(range, progressOf(6, 10), "2026-01-12", cal).behind).toBe(false);
    expect(scheduleStatus(range, progressOf(6, 10), "2026-01-12", cal).reason).toBeNull();
  });

  it("is never behind before it starts, when complete, or when empty", () => {
    expect(scheduleStatus(range, progressOf(0, 10), "2026-01-05", cal)).toMatchObject({ behind: false, elapsed: 0 });
    expect(scheduleStatus(range, progressOf(0, 10), "2026-01-01", cal).behind).toBe(false);
    expect(scheduleStatus(range, progressOf(10, 10), "2026-02-01", cal).behind).toBe(false);
    expect(scheduleStatus({ startDate: "2026-01-05", endDate: null }, progressOf(0, 0), "2026-02-01", cal)).toEqual({
      behind: false,
      elapsed: null,
      reason: null,
    });
  });

  it("is behind past the end with anything open", () => {
    const s = scheduleStatus(range, progressOf(9, 10), "2026-01-20", cal);
    expect(s).toMatchObject({ behind: true, elapsed: 1 });
    expect(s.reason).toBe("90% done, end date 16 Jan has passed");
  });

  it("never reads as equal shares when only just behind", () => {
    // 4 working days of 9 elapsed (44.4%), 4 of 9 tasks... done 44.4% is not below; 3 of 7 (42.9%) is.
    const s = scheduleStatus(range, progressOf(3, 7), "2026-01-09", cal);
    expect(s.behind).toBe(true);
    expect(s.reason).toBe("42% done, 45% of the time elapsed");
  });

  it("works for a one-day range", () => {
    const day = { startDate: "2026-01-05", endDate: "2026-01-05" };
    expect(scheduleStatus(day, progressOf(0, 1), "2026-01-05", cal).behind).toBe(false);
    expect(scheduleStatus(day, progressOf(0, 1), "2026-01-06", cal).behind).toBe(true);
  });
});
