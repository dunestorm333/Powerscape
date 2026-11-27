/*
 * Helpers for the project's Schedule dialog: one table of every
 * phase's dates edited together. Pure, so unit-tested; the dialog only renders them.
 */
import { type ISODate, type PhaseDateEdit, type WorkingCalendar } from "@powerscape/shared";

export interface ScheduleRow {
  id: number;
  name: string;
  startDate: ISODate;
  endDate: ISODate;
}

/**
 * The rows that differ from the saved ones, as the request body lists them. A row with no saved
 * dates is an unscheduled phase being scheduled, so it always counts.
 */
export function changedRows(saved: readonly ScheduleRow[], draft: readonly ScheduleRow[]): PhaseDateEdit[] {
  const byId = new Map(saved.map((r) => [r.id, r]));
  return draft
    .filter((r) => {
      const was = byId.get(r.id);
      return was === undefined || was.startDate !== r.startDate || was.endDate !== r.endDate;
    })
    .map((r) => ({ id: r.id, startDate: r.startDate, endDate: r.endDate }));
}

/** Working days a phase spans, both ends counted ("10" for a two-week phase). */
export function workingDaysOf(row: Pick<ScheduleRow, "startDate" | "endDate">, cal: WorkingCalendar): number {
  if (row.endDate < row.startDate) return 0;
  return cal.workingDaysBetween(row.startDate, row.endDate) + (cal.isWorkingDay(row.startDate) ? 1 : 0);
}

/** Problems with a row, keyed by phase id: an inverted range, or dates outside the project's. */
export function rowErrors(rows: readonly ScheduleRow[], project: { startDate: ISODate; predictedEndDate: ISODate }): Map<number, string> {
  const errors = new Map<number, string>();
  for (const r of rows) {
    if (r.startDate === "" || r.endDate === "") errors.set(r.id, "Pick a start and an end date.");
    else if (r.endDate < r.startDate) errors.set(r.id, "The end is before the start.");
    else if (r.startDate < project.startDate) errors.set(r.id, "Starts before the project does.");
  }
  return errors;
}

/**
 * The phases packed back-to-back in the order given: the first keeps its start, and each next one
 * starts the working day after the previous ends, keeping its length in working days.
 */
export function compactRows(rows: readonly ScheduleRow[], cal: WorkingCalendar): ScheduleRow[] {
  let next: ISODate | null = null;
  return rows.map((r) => {
    const length = Math.max(workingDaysOf(r, cal), 1);
    const startDate: ISODate = next ?? r.startDate;
    const endDate = cal.addWorkingDays(startDate, cal.isWorkingDay(startDate) ? length - 1 : length);
    next = cal.addWorkingDays(endDate, 1);
    return { ...r, startDate, endDate };
  });
}

/**
 * The phases stretched across the project in the order given: they split the project's working
 * days, from its start to its end, into consecutive blocks of equal working days, so the first
 * phase starts when the project does and the last ends when it does. Weekends are never a start or
 * an end, and each phase starts the working day after the previous one ends, as Compact does. A
 * span that doesn't divide evenly gives the spare day to the earlier phases; when there are more
 * phases than working days every phase still gets one day, running past the project's end (the
 * dialog flags it, as it does for Compact).
 */
export function expandRows(
  rows: readonly ScheduleRow[],
  project: { startDate: ISODate; predictedEndDate: ISODate },
  cal: WorkingCalendar,
): ScheduleRow[] {
  if (rows.length === 0) return [];
  const total = workingDaysOf({ startDate: project.startDate, endDate: project.predictedEndDate }, cal);
  const length = Math.floor(total / rows.length);
  const spare = total % rows.length;
  let next: ISODate = project.startDate;
  return rows.map((r, i) => {
    const startDate = next;
    const span = Math.max(length + (i < spare ? 1 : 0), 1);
    const endDate = cal.addWorkingDays(startDate, cal.isWorkingDay(startDate) ? span - 1 : span);
    next = cal.addWorkingDays(endDate, 1);
    return { ...r, startDate, endDate };
  });
}

/**
 * The phases moved by `days` working days (both ends), as when the project's start moves and its
 * phases go with it. Zero days returns the same rows untouched.
 */
export function shiftRows(rows: readonly ScheduleRow[], days: number, cal: WorkingCalendar): ScheduleRow[] {
  if (days === 0) return [...rows];
  return rows.map((r) => ({
    ...r,
    startDate: cal.addWorkingDays(r.startDate, days),
    endDate: cal.addWorkingDays(r.endDate, days),
  }));
}

/** What the Schedule dialog saves: the phases it changed, and the project's dates when it changed them. */
export interface ScheduleSaveInput {
  phases: PhaseDateEdit[];
  project?: { startDate: ISODate; predictedEndDate: ISODate };
  /** Scheduled phases whose dates are removed, so they are unscheduled again. */
  unschedule?: number[];
}

export type PinMode = "start" | "end";
/**
 * Pins a day as a phase's start or end. Pinning the start past the end drags the end to the same
 * day, and pinning the end before the start drags the start back, so the range never inverts.
 * Pinning a start moves on to the end, ready for the next click.
 */
export function pinDay(row: ScheduleRow, mode: PinMode, day: ISODate): { row: ScheduleRow; next: PinMode } {
  if (mode === "start") return { row: { ...row, startDate: day, endDate: row.endDate < day ? day : row.endDate }, next: "end" };
  return { row: { ...row, endDate: day, startDate: row.startDate > day ? day : row.startDate }, next: "end" };
}

/** The end the project needs to hold every row, when a row ends after the project's current end (saving extends the project to it). */
export function neededProjectEnd(rows: readonly ScheduleRow[], project: { predictedEndDate: ISODate }): ISODate | null {
  const latest = rows.reduce((d, r) => (r.endDate > d ? r.endDate : d), project.predictedEndDate);
  return latest > project.predictedEndDate ? latest : null;
}

/** The phases with no dates yet, in phase order, for the dialog to schedule. */
export function unscheduledOf<P extends { id: number; name: string; startDate: ISODate | null }>(phases: readonly P[]): { id: number; name: string }[] {
  return phases.filter((p) => p.startDate === null).map((p) => ({ id: p.id, name: p.name }));
}

/**
 * Expand over every phase in phase order, giving unscheduled ones their first dates too: each
 * phase is the draft row it has, or a fresh one for an unscheduled phase.
 */
export function expandAll(
  order: readonly { id: number; name: string }[],
  draft: readonly ScheduleRow[],
  project: { startDate: ISODate; predictedEndDate: ISODate },
  cal: WorkingCalendar,
): ScheduleRow[] {
  const byId = new Map(draft.map((r) => [r.id, r]));
  const rows = order.map((p) => byId.get(p.id) ?? { id: p.id, name: p.name, startDate: project.startDate, endDate: project.startDate });
  return expandRows(rows, project, cal);
}

/** The phases that have dates, as schedule rows. */
export function scheduleRowsOf(phases: readonly { id: number; name: string; startDate: ISODate | null; endDate: ISODate | null }[]): ScheduleRow[] {
  return phases.flatMap((p) => (p.startDate && p.endDate ? [{ id: p.id, name: p.name, startDate: p.startDate, endDate: p.endDate }] : []));
}

/** The months (first day of each) a calendar of the rows and the project spans, in order, plus `extraMonths` after the last so a later end can be pinned and `earlierMonths` before the first so an earlier start can. */
export function calendarMonths(rows: readonly ScheduleRow[], project: { startDate: ISODate; predictedEndDate: ISODate }, extraMonths = 0, earlierMonths = 0): ISODate[] {
  const first = rows.reduce((d, r) => (r.startDate < d ? r.startDate : d), project.startDate).slice(0, 7);
  const last = rows.reduce((d, r) => (r.endDate > d ? r.endDate : d), project.predictedEndDate).slice(0, 7);
  const months: ISODate[] = [];
  let year = Number(first.slice(0, 4));
  let month = Number(first.slice(5, 7)) - earlierMonths;
  while (month <= 0) {
    month += 12;
    year--;
  }
  let remaining = extraMonths;
  while (`${year}-${String(month).padStart(2, "0")}` <= last || remaining-- > 0) {
    months.push(`${year}-${String(month).padStart(2, "0")}-01`);
    if (++month > 12) {
      month = 1;
      year++;
    }
  }
  return months;
}

/** The phases that cover `day`, in order. */
export function phasesOnDay(rows: readonly ScheduleRow[], day: ISODate): ScheduleRow[] {
  return rows.filter((r) => r.startDate <= day && day <= r.endDate);
}
