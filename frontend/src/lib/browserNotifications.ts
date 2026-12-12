import type { NotificationEventDTO } from "@powerscape/shared";

/*
 * Browser (system) notifications: every notification the server announces over the stream (its In-app switch is on) is also shown as one. They ride the live-update stream, so they fire only while the
 * app is open. Permission is asked for from the Profile page only, never on load.
 */

export type BrowserPermission = NotificationPermission | "unsupported";

export function browserPermission(): BrowserPermission {
  return typeof Notification === "undefined"
    ? "unsupported"
    : Notification.permission;
}

/** Asks the browser for permission (from a click) and returns the answer. */
export async function requestBrowserPermission(): Promise<BrowserPermission> {
  if (typeof Notification === "undefined") return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return browserPermission();
  }
}

export type TestResult = "sent" | "denied" | "unsupported" | "failed";

/** Shows a local test notification straight through the Notification API, asking for permission first if it hasn't been decided. */
export async function sendTestBrowserNotification(appName: string): Promise<TestResult> {
  let permission = browserPermission();
  if (permission === "unsupported") return "unsupported";
  if (permission === "default") permission = await requestBrowserPermission();
  if (permission === "unsupported") return "unsupported";
  if (permission !== "granted") return "denied";
  try {
    new Notification(appName, {
      body: "Browser notifications are working.",
      tag: "powerscape-test",
    });
    return "sent";
  } catch {
    return "failed";
  }
}

const CLAIM_PREFIX = "powerscape:notified:";
const CLAIM_TTL_MS = 60_000;
const claimedHere = new Set<number>();

/**
 * Claims a notification for this tab. Every open tab gets the same stream event; the first to
 * record a claim in localStorage (shared by the tabs of this browser) shows it and the others
 * stay quiet. The notification's `tag` also collapses any duplicate that slips through a race.
 * Without storage, only this tab's own memory guards against repeats.
 */
export function claimNotification(
  id: number,
  now: number = Date.now(),
): boolean {
  if (claimedHere.has(id)) return false;
  claimedHere.add(id);
  try {
    const key = CLAIM_PREFIX + id;
    const claimedAt = Number(localStorage.getItem(key));
    if (claimedAt && now - claimedAt < CLAIM_TTL_MS) return false;
    localStorage.setItem(key, String(now));
    // Forget old claims so the store doesn't grow.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (
        k?.startsWith(CLAIM_PREFIX) &&
        now - Number(localStorage.getItem(k)) >= CLAIM_TTL_MS
      )
        localStorage.removeItem(k);
    }
  } catch {
    // Storage unavailable: show it.
  }
  return true;
}

/** Shows a system notification for `event` when allowed; returns whether it was shown. */
export function showBrowserNotification(
  event: NotificationEventDTO,
  onOpen: (link: string | null) => void,
): boolean {
  if (browserPermission() !== "granted") return false;
  if (!claimNotification(event.id)) return false;
  try {
    const n = new Notification(event.title, {
      body: event.text ?? undefined,
      tag: `powerscape-${event.id}`,
    });
    n.onclick = () => {
      n.close();
      window.focus();
      onOpen(event.link);
    };
    return true;
  } catch {
    return false;
  }
}

/** Parses a stream event's JSON payload; null when it isn't a notification event. */
export function parseNotificationEvent(
  raw: string,
): NotificationEventDTO | null {
  try {
    const data = JSON.parse(raw) as Partial<NotificationEventDTO> | null;
    if (
      !data ||
      typeof data !== "object" ||
      typeof data.id !== "number" ||
      typeof data.title !== "string"
    )
      return null;
    return {
      id: data.id,
      type: data.type as NotificationEventDTO["type"],
      title: data.title,
      text: typeof data.text === "string" ? data.text : null,
      link: typeof data.link === "string" ? data.link : null,
    };
  } catch {
    return null;
  }
}
