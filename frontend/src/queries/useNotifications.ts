import { useEffect } from "react";
import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import type { NotificationListDTO } from "@powerscape/shared";
import { endpoints } from "../api/endpoints";

/*
 * The header bell (§2.5): the current user's notifications, newest first, a page at a time.
 * Refetched at once when the server announces a new one (a server-sent-events stream), and, as a
 * fallback if the stream is down, when the window regains focus and every minute; the unread
 * count comes with every page.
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

/** Keeps the bell live: refetches the lists whenever the server says a notification arrived. */
export function useNotificationStream() {
  const qc = useQueryClient();
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource("/api/notifications/stream");
    const refresh = () => void qc.invalidateQueries({ queryKey: notificationKeys.all });
    source.addEventListener("notification", refresh);
    // After a dropped connection comes back, catch up on anything sent meanwhile.
    let opened = false;
    source.onopen = () => {
      if (opened) refresh();
      opened = true;
    };
    return () => source.close();
  }, [qc]);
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
    onSettled: () => qc.invalidateQueries({ queryKey: notificationKeys.all }),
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
    onSettled: () => qc.invalidateQueries({ queryKey: notificationKeys.all }),
  });
}
