import type { NotificationRowKey } from "@powerscape/shared";

/** Hours as a label: "1 hour", "24 hours", "2 days", "1 week". */
export function hoursLabel(hours: number): string {
  if (hours % 168 === 0) return hours === 168 ? "1 week" : `${hours / 168} weeks`;
  if (hours % 24 === 0) return hours === 24 ? "1 day" : `${hours / 24} days`;
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

export type HoursKey = "dueSoonHours" | "overdueAfterHours";

export interface NotificationRow {
  key: NotificationRowKey;
  label: string;
  hint: string;
  hours?: { key: HoursKey; label: string };
}

/** The notification types the preferences list, grouped. A new type is added here once. */
export const NOTIFICATION_GROUPS: { heading: string; rows: NotificationRow[] }[] = [
  {
    heading: "Tasks",
    rows: [
      {
        key: "dueSoon",
        label: "Almost due",
        hint: "Before a task's reminder time.",
        hours: { key: "dueSoonHours", label: "Notify me before" },
      },
      { key: "due", label: "Due", hint: "When a task reaches its reminder time." },
      {
        key: "overdue",
        label: "Overdue",
        hint: "When a task is still not done after its reminder time, and when a phase of a project you manage passes its end date with tasks open.",
        hours: { key: "overdueAfterHours", label: "Notify me after" },
      },
      { key: "assigned", label: "Assigned to me", hint: "When a task is given to you." },
      { key: "subscribed", label: "Subscribed to a task", hint: "When you're added as a subscriber of a task." },
      { key: "commentMention", label: "Mentioned in a comment", hint: "When someone @mentions you in a task's comment." },
    ],
  },
  {
    heading: "Projects",
    rows: [
      { key: "projectStarted", label: "Project started", hint: "When a project you're subscribed to starts." },
      { key: "projectCompleted", label: "Project completed", hint: "When a project you're subscribed to is complete." },
      { key: "projectDelayed", label: "Project delayed", hint: "When auto-shift pushes back a project you're subscribed to." },
      { key: "phaseUnblocked", label: "Phase can start", hint: "When a phase you have open tasks in can start, because the phases before it are done." },
      { key: "scheduleConflict", label: "Schedule conflict", hint: "When a project you're subscribed to has a schedule conflict." },
    ],
  },
];
