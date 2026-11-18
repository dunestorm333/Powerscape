/**
 * A five-field cron expression (minute hour day-of-month month day-of-week), evaluated in the
 * process's local time zone (UTC unless TZ is set). Fields take `*`, numbers, `a-b` ranges,
 * steps written as a slash and a number after a star or a range, and comma lists; months and weekdays also take three-letter names.
 * Day of week is 0-7 with both 0 and 7 meaning Sunday. When both day fields are restricted a
 * day matching either one runs, as in classic cron.
 */
export interface CronSchedule {
  minutes: ReadonlySet<number>;
  hours: ReadonlySet<number>;
  daysOfMonth: ReadonlySet<number>;
  months: ReadonlySet<number>;
  daysOfWeek: ReadonlySet<number>;
  /** True when the field was `*`, which decides how the two day fields combine. */
  anyDayOfMonth: boolean;
  anyDayOfWeek: boolean;
}

const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

interface FieldSpec {
  name: string;
  min: number;
  max: number;
  names?: string[];
  nameBase?: number;
}

const FIELDS: FieldSpec[] = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12, names: MONTH_NAMES, nameBase: 1 },
  { name: "day of week", min: 0, max: 7, names: DAY_NAMES, nameBase: 0 },
];

function parseValue(text: string, spec: FieldSpec): number {
  const named = spec.names?.indexOf(text.toLowerCase()) ?? -1;
  const value = named >= 0 ? named + spec.nameBase! : /^\d+$/.test(text) ? Number(text) : NaN;
  if (!Number.isInteger(value) || value < spec.min || value > spec.max) {
    throw new Error(`"${text}" is not a valid ${spec.name} (${spec.min}-${spec.max})`);
  }
  return value;
}

function parseField(text: string, spec: FieldSpec): Set<number> {
  const values = new Set<number>();
  for (const part of text.split(",")) {
    if (!part) throw new Error(`the ${spec.name} field has an empty entry`);
    const [range = "", step, ...extra] = part.split("/");
    if (extra.length > 0) throw new Error(`"${part}" is not a valid ${spec.name} entry`);
    let from: number;
    let to: number;
    if (range === "*") {
      from = spec.min;
      to = spec.max;
    } else if (range.includes("-")) {
      const [a = "", b = "", ...more] = range.split("-");
      if (more.length > 0) throw new Error(`"${part}" is not a valid ${spec.name} entry`);
      from = parseValue(a, spec);
      to = parseValue(b, spec);
      if (from > to) throw new Error(`"${part}" is a backwards ${spec.name} range`);
    } else {
      from = parseValue(range, spec);
      to = step === undefined ? from : spec.max;
    }
    let by = 1;
    if (step !== undefined) {
      if (!/^\d+$/.test(step) || Number(step) < 1) throw new Error(`"${step}" is not a valid step in the ${spec.name} field`);
      by = Number(step);
    }
    for (let v = from; v <= to; v += by) values.add(spec.name === "day of week" && v === 7 ? 0 : v);
  }
  return values;
}

/** Parses an expression; throws an Error saying what is wrong with it. */
export function parseCron(expression: string): CronSchedule {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5 || parts[0] === "") {
    throw new Error(`a cron expression has five fields (minute hour day-of-month month day-of-week), got ${parts[0] === "" ? 0 : parts.length}`);
  }
  const [minutes, hours, daysOfMonth, months, daysOfWeek] = FIELDS.map((spec, i) => parseField(parts[i]!, spec));
  return {
    minutes: minutes!,
    hours: hours!,
    daysOfMonth: daysOfMonth!,
    months: months!,
    daysOfWeek: daysOfWeek!,
    anyDayOfMonth: parts[2]!.startsWith("*"),
    anyDayOfWeek: parts[4]!.startsWith("*"),
  };
}

function dayMatches(s: CronSchedule, day: Date): boolean {
  if (!s.months.has(day.getMonth() + 1)) return false;
  const byDate = s.daysOfMonth.has(day.getDate());
  const byWeekday = s.daysOfWeek.has(day.getDay());
  if (s.anyDayOfMonth && s.anyDayOfWeek) return true;
  if (s.anyDayOfMonth) return byWeekday;
  if (s.anyDayOfWeek) return byDate;
  return byDate || byWeekday;
}

/** The first matching minute strictly after `after`, or null when none exists within about eight years. */
export function nextCronRun(schedule: CronSchedule, after: Date): Date | null {
  const hours = [...schedule.hours].sort((a, b) => a - b);
  const minutes = [...schedule.minutes].sort((a, b) => a - b);
  const start = new Date(after.getTime());
  start.setSeconds(0, 0);
  for (let offset = 0; offset < 366 * 8; offset++) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
    if (!dayMatches(schedule, day)) continue;
    for (const h of hours) {
      for (const m of minutes) {
        const candidate = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
        // A local time skipped by a daylight-saving change comes out as a different hour.
        if (candidate.getHours() !== h || candidate.getTime() <= after.getTime()) continue;
        return candidate;
      }
    }
  }
  return null;
}
