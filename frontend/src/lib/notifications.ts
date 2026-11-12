/*
 * The bell's helpers. A notification's wording and link target (PROJECT_PLAN.md §2.5, §2.4, §2.6)
 * live in @powerscape/shared, so the bell and the notification emails (Phase 6.13) say the same
 * thing; they are re-exported here for the bell.
 */
export { notificationTarget, notificationText, shortDay, type NotificationTarget, type NotificationText } from "@powerscape/shared";

/** "just now", "5 min ago", "3 h ago", "2 d ago", then the date. */
export function relativeTime(createdAt: string, now: number): string {
  const then = Date.parse(createdAt);
  if (Number.isNaN(then)) return "";
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d} d ago`;
  return new Date(then).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Accessible name of the bell: "Notifications, 3 unread". */
export function bellLabel(unread: number): string {
  return unread > 0 ? `Notifications, ${unread} unread` : "Notifications";
}

/** Text for the bell's badge: the count, capped at "99+". */
export function badgeText(unread: number): string | null {
  if (unread <= 0) return null;
  return unread > 99 ? "99+" : String(unread);
}
