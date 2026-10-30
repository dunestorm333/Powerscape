/** A calendar date with no time component, "YYYY-MM-DD". Compares correctly as a string. */
export type ISODate = string;

const DAY_MS = 86_400_000;

export function parseDate(date: ISODate): number {
  return Date.parse(`${date}T00:00:00Z`);
}

export function formatDate(ms: number): ISODate {
  return new Date(ms).toISOString().slice(0, 10);
}

export function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = parseDate(value);
  return !Number.isNaN(ms) && formatDate(ms) === value;
}

export function todayISO(): ISODate {
  return new Date().toISOString().slice(0, 10);
}

/** The calendar date at `now` in an IANA time zone (falls back to UTC for an unknown zone). */
export function todayInZone(timeZone: string, now: Date = new Date()): ISODate {
  try {
    // The en-CA locale formats dates as YYYY-MM-DD.
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function addDays(date: ISODate, days: number): ISODate {
  return formatDate(parseDate(date) + days * DAY_MS);
}

/** Calendar days from `a` to `b` (negative when `b` is earlier). */
export function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((parseDate(b) - parseDate(a)) / DAY_MS);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(date: ISODate): number {
  return new Date(parseDate(date)).getUTCDay();
}

export interface WorkingCalendar {
  isWorkingDay(date: ISODate): boolean;
  /** Steps `n` working days forward (or back when negative). `n = 0` returns `date` unchanged. */
  addWorkingDays(date: ISODate, n: number): ISODate;
  /** Working days in (a, b]; negative when `b` is before `a`. */
  workingDaysBetween(a: ISODate, b: ISODate): number;
}

export interface WorkingCalendarOptions {
  /** Weekday numbers that are working days (0 = Sunday). Defaults to Monday–Friday. */
  workingWeekdays?: readonly number[];
}

export function createWorkingCalendar(options: WorkingCalendarOptions = {}): WorkingCalendar {
  const workingWeekdays = new Set(options.workingWeekdays ?? [1, 2, 3, 4, 5]);
  if (workingWeekdays.size === 0) throw new Error("A working calendar needs at least one working weekday");

  const isWorkingDay = (date: ISODate) => workingWeekdays.has(weekday(date));

  function addWorkingDays(date: ISODate, n: number): ISODate {
    const step = n < 0 ? -1 : 1;
    let remaining = Math.abs(n);
    let current = date;
    while (remaining > 0) {
      current = addDays(current, step);
      if (isWorkingDay(current)) remaining--;
    }
    return current;
  }

  function workingDaysBetween(a: ISODate, b: ISODate): number {
    if (b < a) return -workingDaysBetween(b, a);
    let count = 0;
    for (let current = a; current < b; ) {
      current = addDays(current, 1);
      if (isWorkingDay(current)) count++;
    }
    return count;
  }

  return { isWorkingDay, addWorkingDays, workingDaysBetween };
}

export const defaultCalendar = createWorkingCalendar();

/**
 * Predicted end date for work starting on `start` that takes `hours`,
 * at `hoursPerDay` per working day. The start day counts as the first day.
 */
export function predictEndDate(
  start: ISODate,
  hours: number,
  cal: WorkingCalendar = defaultCalendar,
  hoursPerDay = 8,
): ISODate {
  const days = Math.max(1, Math.ceil(hours / hoursPerDay));
  return cal.addWorkingDays(start, days - 1);
}
