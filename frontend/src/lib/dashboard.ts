import { DASHBOARD_SCOPES, NEEDS_YOU_REASONS, type DashboardScope, type DashboardTaskDTO, type NeedsYouReason } from "@powerscape/shared";
import { browserStorage } from "./expandedProjects";

/** The Needs you group headings, in the order the groups show. */
export const NEEDS_YOU_HEADING: Record<NeedsYouReason, string> = {
  overdue: "Overdue",
  due_today: "Due today",
  high_priority: "High priority",
  in_review: "In review",
};

export interface NeedsYouGroup {
  reason: NeedsYouReason;
  tasks: DashboardTaskDTO[];
}

/**
 * The Needs you list as groups, one per reason in `NEEDS_YOU_REASONS` order, each with its pinned
 * tasks first and otherwise in the server's order. Empty groups are left out. With `limit`, only
 * the first `limit` tasks in that display order are kept.
 */
export function groupNeedsYou(tasks: readonly DashboardTaskDTO[], limit = Infinity): NeedsYouGroup[] {
  let left = limit;
  const groups: NeedsYouGroup[] = [];
  for (const reason of NEEDS_YOU_REASONS) {
    const inGroup = tasks.filter((t) => t.reason === reason);
    const ordered = [...inGroup.filter((t) => t.isPinned), ...inGroup.filter((t) => !t.isPinned)];
    const kept = ordered.slice(0, Math.max(0, left));
    left -= kept.length;
    if (kept.length > 0) groups.push({ reason, tasks: kept });
  }
  return groups;
}

const SCOPE_KEY = "powerscape-dashboard-scope";

/** The scope `userId` last chose on Home in this browser; Mine when none is stored or storage is blocked. */
export function readDashboardScope(userId: number): DashboardScope {
  try {
    const stored = browserStorage()?.getItem(`${SCOPE_KEY}:${userId}`);
    return (DASHBOARD_SCOPES as readonly string[]).includes(stored ?? "") ? (stored as DashboardScope) : "mine";
  } catch {
    return "mine";
  }
}

export function writeDashboardScope(userId: number, scope: DashboardScope): void {
  try {
    browserStorage()?.setItem(`${SCOPE_KEY}:${userId}`, scope);
  } catch {
    // Storage blocked (private mode, quota): the choice lasts for this visit only.
  }
}

/** "Good morning" / "Good afternoon" / "Good evening" for a `YYYY-MM-DDTHH:mm` local time. */
export function greeting(now: string): string {
  const hour = Number(now.slice(11, 13));
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** A local date (`YYYY-MM-DD`, or the date part of a date-time) as "Monday 14 December". */
export function longDate(value: string): string {
  return new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}

/** A local date as "14 Dec". */
export function shortDate(value: string): string {
  return new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
}

/** "1 task" / "3 tasks". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
