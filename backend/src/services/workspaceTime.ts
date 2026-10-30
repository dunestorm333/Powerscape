import { nowInZone, todayInZone, type ISODate, type LocalDateTime } from "@powerscape/shared";

/**
 * The workspace's time zone (`WORKSPACE_TIMEZONE`, default UTC): due status and the overdue job
 * decide what "today" is by the calendar date there. Set once when the app is built.
 */
let timeZone = "UTC";

export function setWorkspaceTimezone(zone: string): void {
  timeZone = zone;
}

export function workspaceToday(now: Date = new Date()): ISODate {
  return todayInZone(timeZone, now);
}

/** The current date and minute in the workspace's time zone, "YYYY-MM-DDTHH:mm" (what reminders are compared with). */
export function workspaceNow(now: Date = new Date()): LocalDateTime {
  return nowInZone(timeZone, now);
}
