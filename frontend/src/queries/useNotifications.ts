import { useEffect } from "react";
import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import type { NotificationListDTO } from "@powerscape/shared";
import { useRouter } from "@tanstack/react-router";
import { CLIENT_ID } from "../api/clientId";
import { endpoints } from "../api/endpoints";
import { parseNotificationEvent, showBrowserNotification } from "../lib/browserNotifications";
import { applyChangeKinds, catchUpLive } from "./useLiveSync";
import { dashboardKeys } from "./useDashboard";

/*
 * The header bell: the current user's notifications, newest first, a page at a time.
 * Refetched at once when the server announces a new one (a server-sent-events stream), and, as a
 * fallback if the stream is down, when the window regains focus and every minute; the unread
 * count comes with every page. The same stream also carries `changed` events: when
 * anyone — another user, this user in another tab, or an MCP client writing through their key —
 * changes data, every tab but the one that made the change refetches what that kind of change can
 * have moved, without a page refresh.
 */

export const notificationKeys = {
  all: ["notifications"] as const,
  list: (unreadOnly: boolean) => ["notifications", { unreadOnly }] as const,
};

const PAGE = 20;
const POLL_MS = 60_000;

export function useNotifications(unreadOnly = false) {
  return useInfiniteQuery({
    queryKey: notificationKeys.list(unreadOnly),
    queryFn: ({ pageParam }) => endpoints.notifications({ unread: unreadOnly, before: pageParam, limit: PAGE }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    refetchInterval: POLL_MS,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });
}

/** Keeps the app live: refetches what the server says has changed — notifications, or any data. */
export function useNotificationStream() {
  const qc = useQueryClient();
  const router = useRouter();
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource(`/api/notifications/stream?client=${encodeURIComponent(CLIENT_ID)}`);
    // The Home dashboard's Unread tile counts notifications, so it refreshes with them.
    const refresh = () => void invalidateNotifications(qc);
    source.addEventListener("notification", (event) => {
      refresh();
      // The event says whether this user wants it as a system notification; nothing fires without permission.
      const parsed = parseNotificationEvent((event as MessageEvent<string>).data);
      if (parsed) showBrowserNotification(parsed, (link) => router.history.push(link ?? "/"));
    });
    source.addEventListener("changed", (event) => {
      // Payload: { kinds: ["task", ...] } merged server-side. A malformed event is ignored: the
      // views stay stale only until the next one, the reconnect catch-up or a window focus.
      try {
        const data: unknown = JSON.parse((event as MessageEvent<string>).data);
        const kinds = data !== null && typeof data === "object" && Array.isArray((data as { kinds?: unknown }).kinds)
          ? ((data as { kinds: unknown[] }).kinds.filter((k): k is string => typeof k === "string"))
          : [];
        applyChangeKinds(qc, kinds);
      } catch {
        // Ignored, as above.
      }
    });
    // After a dropped connection comes back, catch up on anything sent or missed meanwhile.
    let opened = false;
    source.onopen = () => {
      if (opened) {
        refresh();
        catchUpLive(qc);
      }
      opened = true;
    };
    return () => source.close();
  }, [qc, router]);
}

/** Refetches the bell's lists and the Home dashboard, whose Unread tile counts them. */
function invalidateNotifications(qc: QueryClient) {
  return Promise.all([qc.invalidateQueries({ queryKey: notificationKeys.all }), qc.invalidateQueries({ queryKey: dashboardKeys.all })]);
}

type Pages = InfiniteData<NotificationListDTO, number | undefined>;

/** Edits every cached page (read state and unread count), for instant feedback. */
function patchCached(qc: QueryClient, edit: (list: NotificationListDTO) => NotificationListDTO) {
  qc.setQueriesData<Pages>({ queryKey: notificationKeys.all }, (data) => (data ? { ...data, pages: data.pages.map(edit) } : data));
}

export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.markNotification(id, true),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: notificationKeys.all });
      const now = new Date().toISOString();
      // The unread count is the same on every page, so whether this one was unread is decided once.
      const wasUnread = qc
        .getQueriesData<Pages>({ queryKey: notificationKeys.all })
        .some(([, data]) => data?.pages.some((p) => p.notifications.some((n) => n.id === id && n.readAt === null)));
      patchCached(qc, (list) => ({
        ...list,
        notifications: list.notifications.map((n) => (n.id === id && n.readAt === null ? { ...n, readAt: now } : n)),
        unreadCount: wasUnread ? Math.max(0, list.unreadCount - 1) : list.unreadCount,
      }));
    },
    onSettled: () => invalidateNotifications(qc),
  });
}

export function useMarkAllNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => endpoints.markAllNotificationsRead(),
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: notificationKeys.all });
      const now = new Date().toISOString();
      patchCached(qc, (list) => ({
        ...list,
        notifications: list.notifications.map((n) => (n.readAt === null ? { ...n, readAt: now } : n)),
        unreadCount: 0,
      }));
    },
    onSettled: () => invalidateNotifications(qc),
  });
}
