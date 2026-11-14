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

/** A date and time of day with no zone, "YYYY-MM-DDTHH:mm", read in the workspace's time zone. Compares correctly as a string. */
export type LocalDateTime = string;

export function isValidDateTime(value: string): boolean {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(value);
  return !!m && isValidDate(m[1]!) && Number(m[2]) <= 23 && Number(m[3]) <= 59;
}

/** The date and minute at `now` in an IANA time zone (falls back to UTC for an unknown zone). */
export function nowInZone(timeZone: string, now: Date = new Date()): LocalDateTime {
  const pad = (n: number | string) => String(n).padStart(2, "0");
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(now);
    const get = (type: string) => parts.find((p) => p.type === type)!.value;
    return `${get("year")}-${get("month")}-${get("day")}T${pad(get("hour") === "24" ? "00" : get("hour"))}:${get("minute")}`;
  } catch {
    return now.toISOString().slice(0, 16);
  }
}

/** The calendar date of a local date and time. */
export function datePart(value: LocalDateTime): ISODate {
  return value.slice(0, 10);
}

/** A Saturday becomes the Friday before it and a Sunday the Monday after it; other days stay. */
export function snapToMondayOrFriday(date: ISODate): ISODate {
  const day = weekday(date);
  if (day === 6) return addDays(date, -1);
  if (day === 0) return addDays(date, 1);
  return date;
}

/**
 * A reminder moved by `days` working days, keeping its time of day. A reminder never lands on a
 * day off: if the result does, it goes to the nearest Monday or Friday. With working weekends
 * every day is a working day, so nothing snaps.
 */
export function shiftDateTime(value: LocalDateTime, days: number, cal: WorkingCalendar): LocalDateTime {
  const moved = cal.addWorkingDays(datePart(value), days);
  return `${cal.isWorkingDay(moved) ? moved : snapToMondayOrFriday(moved)}${value.slice(10)}`;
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

/** Every day of the week is a working day (the workspace's "Working weekends" setting). */
export const sevenDayCalendar = createWorkingCalendar({ workingWeekdays: [0, 1, 2, 3, 4, 5, 6] });

/**
 * The workspace's calendar: Monday to Friday, or every day with working weekends. With working
 * weekends, durations and shifts count calendar days and phases and projects may start or end on
 * any day; without, they start and end on weekdays only.
 */
export function workspaceCalendar(workingWeekends: boolean): WorkingCalendar {
  return workingWeekends ? sevenDayCalendar : defaultCalendar;
}

/** `date` if it is a working day, else the next working day after it. */
export function nextWorkingDay(date: ISODate, cal: WorkingCalendar): ISODate {
  return cal.isWorkingDay(date) ? date : cal.addWorkingDays(date, 1);
}

/** `date` if it is a working day, else the last working day before it. */
export function previousWorkingDay(date: ISODate, cal: WorkingCalendar): ISODate {
  return cal.isWorkingDay(date) ? date : cal.addWorkingDays(date, -1);
}

/**
 * A range moved to working days: a start on a day off goes to the next working day and an end on
 * one to the last working day before it, never before the start.
 */
export function toWorkingRange(start: ISODate, end: ISODate, cal: WorkingCalendar): { start: ISODate; end: ISODate } {
  const s = nextWorkingDay(start, cal);
  const e = previousWorkingDay(end, cal);
  return { start: s, end: e < s ? s : e };
}

/**
 * A range dragged by `deltaDays` calendar days, kept on working days: a start that lands on a day
 * off goes on to the next working day in the direction of the drag (a step back from a Monday
 * lands on the Friday), and the range keeps its length in working days.
 */
export function moveRange(start: ISODate, end: ISODate, deltaDays: number, cal: WorkingCalendar): { start: ISODate; end: ISODate } {
  const length = cal.workingDaysBetween(start, end) + (cal.isWorkingDay(start) ? 1 : 0);
  const landed = addDays(start, deltaDays);
  const newStart = deltaDays < 0 ? previousWorkingDay(landed, cal) : nextWorkingDay(landed, cal);
  return { start: newStart, end: cal.addWorkingDays(newStart, Math.max(length, 1) - 1) };
}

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
