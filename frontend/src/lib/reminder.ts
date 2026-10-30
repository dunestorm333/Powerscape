/*
 * Reminders (PROJECT_PLAN.md Phase 4.5): a task's reminder is "YYYY-MM-DDTHH:mm" in the
 * workspace's time zone, with no zone of its own, so it is formatted from its parts rather than
 * through Date's local zone.
 */
import { isValidDateTime } from "@powerscape/shared";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Jan, 09:00" for a reminder; the input unchanged when it isn't a date and time. */
export function formatReminder(value: string): string {
  if (!isValidDateTime(value)) return value;
  const [date, time] = value.split("T") as [string, string];
  const [, month, day] = date.split("-").map(Number) as [number, number, number];
  return `${day} ${MONTHS[month - 1]}, ${time}`;
}

/** The value of a `datetime-local` input for a reminder ("" for none). They share one format. */
export function toInputValue(reminder: string | null): string {
  return reminder ?? "";
}

/** The reminder an input holds: null when empty or not a complete date and time. */
export function fromInputValue(value: string): string | null {
  return isValidDateTime(value) ? value : null;
}
