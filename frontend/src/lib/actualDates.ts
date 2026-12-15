import type { ISODate, ProjectStatus } from "@powerscape/shared";

/** Where a project's bar really starts and ends when it started or finished ahead of its plan. */
export interface EarlyDates {
  /** The day it was started, when that is before its planned start; null otherwise. */
  start: ISODate | null;
  /** The day it was completed, when that is before its planned end; null otherwise. */
  end: ISODate | null;
}

/**
 * A project started early (Active or Completed with an actual start before `start`) is drawn from
 * that day; one completed early (an actual end before `end`) is drawn up to that day. Late starts
 * and finishes keep the planned dates. `start` and `end` are the dates the bar is drawn at, which
 * differ from the saved ones while it is dragged.
 */
export function earlyDates(
  p: { status: ProjectStatus; actualStartDate: ISODate | null; actualEndDate: ISODate | null },
  start: ISODate,
  end: ISODate,
): EarlyDates {
  const started = p.status === "active" || p.status === "completed";
  const early = started && p.actualStartDate !== null && p.actualStartDate < start ? p.actualStartDate : null;
  const from = early ?? start;
  const finished = p.status === "completed" && p.actualEndDate !== null && p.actualEndDate < end ? p.actualEndDate : null;
  // A bar keeps at least its first day, even if it was completed before the (moved) plan began.
  return { start: early, end: finished === null ? null : finished < from ? from : finished };
}

/** A project not yet completed (Planning or Active) after its planned `end`, so its bar's outline runs on to today. */
export function isOverdue(p: { status: ProjectStatus }, end: ISODate, today: ISODate): boolean {
  return (p.status === "planning" || p.status === "active") && today > end;
}

/** How a project is doing against its planned end date, for the badge in its header. */
export type ScheduleState = "on-target" | "overrunning" | "completed-early" | "completed-late";

export const SCHEDULE_LABEL: Record<ScheduleState, string> = {
  "on-target": "On Target",
  overrunning: "Overrunning",
  // Shown beside the Completed status badge, so they don't repeat it.
  "completed-early": "Early",
  "completed-late": "Late",
};

/**
 * Overrunning: not completed (Planning or Active) after its planned end. A completed project was
 * early or late by its actual end date. Anything else is on target. Archived projects have none.
 */
export function scheduleState(
  p: { status: ProjectStatus; predictedEndDate: ISODate; actualEndDate: ISODate | null },
  today: ISODate,
): ScheduleState | null {
  if (p.status === "archived") return null;
  if (p.status === "completed") {
    if (p.actualEndDate === null || p.actualEndDate === p.predictedEndDate) return "on-target";
    return p.actualEndDate < p.predictedEndDate ? "completed-early" : "completed-late";
  }
  return isOverdue(p, p.predictedEndDate, today) ? "overrunning" : "on-target";
}
