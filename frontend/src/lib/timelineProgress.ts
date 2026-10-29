import { isPhaseBehind, type ISODate, type Progress, type WorkingCalendar } from "@powerscape/shared";
import { shortDate } from "./timelineScale";

/*
 * Progress and "behind" for the roadmap (§2.4): project bars filled to the project's roll-up,
 * phase sub-bars filled to their own progress, and a marker when less is done than the share of
 * the date range already elapsed.
 */

/** Done share in [0, 1], or null when there are no tasks. */
export function progressFraction(progress: Pick<Progress, "done" | "total">): number | null {
  return progress.total === 0 ? null : Math.min(1, Math.max(0, progress.done / progress.total));
}

/** Width of the filled part of a bar `width` wide. Empty (no tasks) means no fill. */
export function fillWidth(width: number, progress: Pick<Progress, "done" | "total">): number {
  return width * (progressFraction(progress) ?? 0);
}

/** "42% complete, 5 of 12 tasks", or "No tasks". */
export function progressText(progress: Progress): string {
  if (progress.percent === null) return "No tasks";
  return `${progress.percent}% complete, ${progress.done} of ${progress.total} task${progress.total === 1 ? "" : "s"}`;
}

export interface ScheduleStatus {
  behind: boolean;
  /** Share of the working days from start to end already elapsed, in [0, 1]; null without an end. */
  elapsed: number | null;
  /** Why it's behind ("30% done, 60% of the time elapsed"); null when not behind. */
  reason: string | null;
}

/**
 * Behind means: some tasks, already started (today after the start), not complete, and the done
 * share is lower than the elapsed share of working days between start and end; past the end
 * date anything incomplete is behind. No tolerance, so the timeline agrees with the focus view
 * (both use the shared `isPhaseBehind`). Empty ranges/phases are never behind.
 */
export function scheduleStatus(
  range: { startDate: ISODate; endDate: ISODate | null },
  progress: Progress,
  today: ISODate,
  cal: WorkingCalendar,
): ScheduleStatus {
  const { startDate, endDate } = range;
  let elapsed: number | null = null;
  if (endDate !== null) {
    if (today <= startDate) elapsed = 0;
    else if (today > endDate) elapsed = 1;
    else {
      const span = cal.workingDaysBetween(startDate, endDate);
      elapsed = span <= 0 ? 1 : Math.min(1, cal.workingDaysBetween(startDate, today) / span);
    }
  }
  const behind = isPhaseBehind(range, progress, today, cal);
  let reason: string | null = null;
  if (behind && endDate !== null) {
    // Round down the done share and up the elapsed share, so the text never reads "50% done,
    // 50% elapsed" for a phase that is only just behind.
    const done = Math.floor((progress.done / progress.total) * 100);
    reason =
      today > endDate
        ? `${done}% done, end date ${shortDate(endDate)} has passed`
        : `${done}% done, ${Math.ceil((elapsed ?? 0) * 100)}% of the time elapsed`;
  }
  return { behind, elapsed, reason };
}
