import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import type { TaskCommentDTO, TaskCommentPageDTO, TaskCommentResultDTO, TaskDTO } from "@powerscape/shared";
import { endpoints } from "../api/endpoints";
import { backlogKey } from "./useBacklog";
import { notificationKeys } from "./useNotifications";
import { phaseKeys, pinnedKey } from "./usePhases";

/*
 * Task comments (Phase 6.17). A task's comments are an infinite query: the first page is the latest
 * 30 (oldest first within the page), each further page ("Show older") the 30 before. A post, edit
 * or delete writes its result straight into that cache, and its new comment count into every task
 * cache that holds the task (a project's or My board's phase list, the backlog, Pinned), so the
 * section header and the cards agree without a refetch. Opening a sheet marks its comments read,
 * which clears the task's unread dot the same way.
 */

export const commentKeys = {
  all: ["comments"] as const,
  task: (taskId: number) => ["comments", taskId] as const,
  candidates: (taskId: number) => ["comments", taskId, "candidates"] as const,
};

type Pages = InfiniteData<TaskCommentPageDTO, number | undefined>;

export function useTaskComments(taskId: number) {
  return useInfiniteQuery({
    queryKey: commentKeys.task(taskId),
    queryFn: ({ pageParam }) => endpoints.taskComments(taskId, { before: pageParam }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.hasOlder ? (last.nextBefore ?? undefined) : undefined),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

/** Every loaded comment, oldest first: the older pages come first, each page already oldest first. */
export function commentsOf(data: { pages: TaskCommentPageDTO[] } | undefined): TaskCommentDTO[] {
  return data ? [...data.pages].reverse().flatMap((p) => p.comments) : [];
}

export function useMentionCandidates(taskId: number, enabled = true) {
  return useQuery({
    queryKey: commentKeys.candidates(taskId),
    queryFn: () => endpoints.mentionCandidates(taskId),
    staleTime: 60_000,
    enabled,
  });
}

/**
 * Refreshes every cached mention picker. Who can be mentioned follows who can see the task, which
 * any member, subscriber or owner change can alter, so this runs after every write (main.tsx).
 */
export function invalidateMentionCandidates(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: commentKeys.all, predicate: (q) => q.queryKey[2] === "candidates" });
}

/** Applies `patch` to the task wherever a cached task list holds it (phase lists, backlog, Pinned). */
export function patchTaskCaches(qc: QueryClient, taskId: number, patch: Partial<Pick<TaskDTO, "commentCount" | "hasUnreadComments">>) {
  const patchList = <T extends { id: number }>(tasks: T[]): T[] =>
    tasks.some((t) => t.id === taskId) ? tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t)) : tasks;
  const patchData = (data: unknown): unknown => {
    if (Array.isArray(data)) return patchList(data as { id: number }[]);
    if (data && typeof data === "object" && Array.isArray((data as { tasks?: unknown }).tasks)) {
      const d = data as { tasks: { id: number }[] };
      const tasks = patchList(d.tasks);
      return tasks === d.tasks ? data : { ...d, tasks };
    }
    return data;
  };
  for (const queryKey of [phaseKeys.all, backlogKey, pinnedKey]) qc.setQueriesData({ queryKey }, patchData);
}

/** Puts a written comment into the task's loaded pages: replaced where it is, else appended to the latest page. */
function storeComment(qc: QueryClient, result: TaskCommentResultDTO) {
  const { comment, commentCount } = result;
  qc.setQueryData<Pages>(commentKeys.task(comment.taskId), (data) => {
    if (!data) return data;
    const present = data.pages.some((p) => p.comments.some((c) => c.id === comment.id));
    const pages = data.pages.map((p, i) => ({
      ...p,
      commentCount,
      total: present ? p.total : p.total + 1,
      comments: present
        ? p.comments.map((c) => (c.id === comment.id ? comment : c))
        : i === 0
          ? [...p.comments, comment]
          : p.comments,
    }));
    return { ...data, pages };
  });
  patchTaskCaches(qc, comment.taskId, { commentCount });
}

export function usePostComment(taskId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => endpoints.postComment(taskId, body),
    onSuccess: (result) => storeComment(qc, result),
  });
}

export function useEditComment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: string }) => endpoints.editComment(id, body),
    onSuccess: (result) => storeComment(qc, result),
  });
}

export function useDeleteComment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.deleteComment(id),
    onSuccess: (result) => storeComment(qc, result),
  });
}

/** Marks the task's comments (and its mention notifications) read; the task's unread dot goes. */
export function useMarkCommentsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: number) => endpoints.markCommentsRead(taskId),
    onSuccess: (result) => {
      patchTaskCaches(qc, result.taskId, { hasUnreadComments: false });
      if (result.notificationsRead > 0) void qc.invalidateQueries({ queryKey: notificationKeys.all });
    },
  });
}
