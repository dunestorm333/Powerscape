import type { ISODate, WorkingCalendar } from "./calendar.js";

export const QUADRANTS = ["do", "schedule", "delegate", "eliminate"] as const;
export type Quadrant = (typeof QUADRANTS)[number];

export const DEFAULT_QUADRANT: Quadrant = "schedule";

/** Preset SLA targets in working days (spec §2.6). Admins can override these. */
export const DEFAULT_SLA_DAYS: Readonly<Record<Quadrant, number>> = {
  do: 1,
  delegate: 3,
  schedule: 10,
  eliminate: 20,
};

export const QUADRANT_LABELS: Readonly<Record<Quadrant, string>> = {
  do: "Do First",
  schedule: "Schedule",
  delegate: "Delegate",
  eliminate: "Eliminate",
};

export type SlaStatus = "not_started" | "on_track" | "at_risk" | "breached" | "met" | "missed";

/** Fraction of the SLA's working days at or below which a task is at risk. */
export const SLA_AT_RISK_FRACTION = 0.25;

/** The calendar date of an ISO-8601 timestamp or date. */
function datePart(value: string): ISODate {
  return value.slice(0, 10);
}

/** SLA due date = addWorkingDays(sla start date, slaDays). */
export function slaDueDate(slaStartedAt: string, slaDays: number, cal: WorkingCalendar): ISODate {
  return cal.addWorkingDays(datePart(slaStartedAt), slaDays);
}

export interface SlaClockInput {
  /** When the task entered its current quadrant (timestamp). */
  quadrantSetAt: string;
  /** The task's phase start date. */
  phaseStartDate: ISODate;
  /** When the phase's last predecessor completed; null if it never had to wait. */
  phaseUnblockedAt: string | null;
  /** True while a predecessor phase is incomplete. */
  phaseBlocked: boolean;
}

/**
 * Start of the SLA clock: the latest of the quadrant change, the phase unblocking and the
 * phase's start date (spec §2.4). Null while the phase is blocked, because the clock has not started.
 */
export function slaClockStart(input: SlaClockInput): string | null {
  if (input.phaseBlocked) return null;
  const candidates = [input.quadrantSetAt, `${input.phaseStartDate}T00:00:00.000Z`];
  if (input.phaseUnblockedAt) candidates.push(input.phaseUnblockedAt);
  return candidates.reduce((latest, c) => (Date.parse(c) > Date.parse(latest) ? c : latest));
}

/** Whether a completed task met its SLA: done on or before the SLA due date. */
export function isSlaMet(completedAt: string, dueDate: ISODate): boolean {
  return datePart(completedAt) <= dueDate;
}

export interface SlaStatusInput {
  /** NULL until the clock starts. */
  slaStartedAt: string | null;
  slaDueDate: ISODate | null;
  /** Working days of the SLA this task was given. */
  slaDays: number;
  /** Recorded result once done. */
  completed: { slaMet: boolean } | null;
  today: ISODate;
}

/**
 * SLA status (spec §2.6). Done tasks are met/missed. Otherwise: breached once past the due
 * date, at risk on the due date or with 25% or less of the SLA's working days left, else on track.
 * A clock that has not started (blocked phase, or start date still in the future) is not_started.
 */
export function slaStatus(input: SlaStatusInput, cal: WorkingCalendar): SlaStatus {
  if (input.completed) return input.completed.slaMet ? "met" : "missed";
  if (!input.slaStartedAt || !input.slaDueDate) return "not_started";
  if (datePart(input.slaStartedAt) > input.today) return "not_started";
  if (input.today > input.slaDueDate) return "breached";
  if (input.today === input.slaDueDate) return "at_risk";
  const remaining = cal.workingDaysBetween(input.today, input.slaDueDate);
  return remaining <= input.slaDays * SLA_AT_RISK_FRACTION ? "at_risk" : "on_track";
}

/** The earlier of the SLA due date and the task's own due date, as shown in the UI. */
export function effectiveDeadline(taskDueDate: ISODate, sla: ISODate | null): ISODate {
  return sla && sla < taskDueDate ? sla : taskDueDate;
}
