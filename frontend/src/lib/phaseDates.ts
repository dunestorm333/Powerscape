/*
 * Helpers for setting a phase's dates (PROJECT_PLAN.md Phase 4.5): the default dates offered for
 * a new phase, the request body of a date change, and reading the earliest allowed start out of
 * the server's 409. Pure, so unit-tested.
 */
import { addDays, DEFAULT_PHASE_WORKING_DAYS, defaultPhaseDates, type ISODate, type PhaseMoveInput, type WorkingCalendar } from "@powerscape/shared";
import { ApiError } from "../api/client";

/**
 * Dates offered for a new phase, like the server's defaults: it starts the working day after the
 * last phase ends and lasts 10 working days; the first phase starts with the project.
 */
export function newPhaseDates(
  lastPhaseEnd: ISODate | null,
  projectStart: ISODate,
  cal: WorkingCalendar,
): { startDate: ISODate; endDate: ISODate } {
  if (lastPhaseEnd === null) {
    return { startDate: projectStart, endDate: cal.addWorkingDays(projectStart, DEFAULT_PHASE_WORKING_DAYS - 1) };
  }
  return defaultPhaseDates(lastPhaseEnd, cal);
}

/** The latest end among phases that have one, or null. */
export function lastPhaseEnd(phases: readonly { endDate: ISODate | null }[]): ISODate | null {
  return phases.reduce<ISODate | null>((latest, p) => (p.endDate !== null && (latest === null || p.endDate > latest) ? p.endDate : latest), null);
}

/** Only the dates that differ from the phase's current ones; null when nothing changed. */
export function dateChanges(
  phase: { startDate: ISODate | null; endDate: ISODate | null },
  next: { start: ISODate; end: ISODate },
): PhaseMoveInput | null {
  const body: PhaseMoveInput = {};
  if (next.start !== phase.startDate) body.startDate = next.start;
  if (next.end !== phase.endDate) body.endDate = next.end;
  return body.startDate === undefined && body.endDate === undefined ? null : body;
}

/** The earliest start a refused phase move reports (409 with `details.earliestStart`), else null. */
export function earliestStartOf(err: unknown): ISODate | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  const d = err.details;
  if (d !== null && typeof d === "object" && "earliestStart" in d && typeof d.earliestStart === "string") return d.earliestStart;
  return null;
}

/** A phase block dragged by `days` calendar days: both dates move, its length is kept. */
export function dragDates(phase: { startDate: ISODate; endDate: ISODate }, days: number): { startDate: ISODate; endDate: ISODate } {
  return { startDate: addDays(phase.startDate, days), endDate: addDays(phase.endDate, days) };
}
