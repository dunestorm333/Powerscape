/*
 * Reminders (PROJECT_PLAN.md Phase 4.5): a task's reminder is "YYYY-MM-DDTHH:mm" in the
 * workspace's time zone, with no zone of its own, so it is formatted from its parts rather than
 * through Date's local zone.
 */
import { isValidDateTime } from "@powerscape/shared";

/** "12 Jan, 09:00" for a reminder; shared with the notification wording. */
export { formatReminder } from "@powerscape/shared";

/** The value of a `datetime-local` input for a reminder ("" for none). They share one format. */
export function toInputValue(reminder: string | null): string {
  return reminder ?? "";
}

/** The reminder an input holds: null when empty or not a complete date and time. */
export function fromInputValue(value: string): string | null {
  return isValidDateTime(value) ? value : null;
}
