import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import type { NotificationListDTO } from "@powerscape/shared";
import { endpoints } from "../api/endpoints";

/*
 * The header bell (§2.5): the current user's notifications, newest first, a page at a time.
 * Refetched when the window regains focus and every minute while the app is open; the unread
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
