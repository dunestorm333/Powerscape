import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import type { TaskCommentDTO, TaskCommentPageDTO, TaskCommentResultDTO, TaskDTO } from "@powerscape/shared";
import { endpoints } from "../api/endpoints";
import { backlogKey } from "./useBacklog";
import { notificationKeys } from "./useNotifications";
import { phaseKeys, pinnedKey } from "./usePhases";

/*
 * Task comments (Phases 6.17 and 6.18). A task's comments are an infinite query: the first page is
 * the latest 30 (oldest first within the page), each further page ("Show older") the 30 before. On
 * a parent that page is the merged thread — its own comments plus its non-archived sub-tasks' —
 * so a write seen from the parent's sheet lands in the parent's page cache even when the comment
 * itself sits on a sub-task; the server's `threadCommentCount` keeps the header honest. A post,
 * edit or delete writes its result straight into that cache, and the commenting task's own new
 * count into every task cache that holds that task (a project's or My board's phase list, the
 * backlog, Pinned), so the section header and the cards agree without a refetch. Opening a sheet
 * marks its thread read, which clears the task's unread dot — and a parent's read clears its
 * sub-tasks' dots too, per the result's summaries.
 */

export const commentKeys = {
  all: ["comments"] as const,
  task: (taskId: number) => ["comments", taskId] as const,
  candidates: (taskId: number) => ["comments", taskId, "candidates"] as const,
  refCandidates: (taskId: number) => ["comments", taskId, "refCandidates"] as const,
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

/** The tasks the `!!` picker offers for this task's thread (Phase 6.18). */
export function useReferenceCandidates(taskId: number, enabled = true) {
  return useQuery({
    queryKey: commentKeys.refCandidates(taskId),
    queryFn: () => endpoints.referenceCandidates(taskId),
    staleTime: 60_000,
    enabled,
  });
}

/**
 * Refreshes every cached mention and reference picker. Who can be mentioned follows who can see
 * the task, and what `!!` offers follows the project's task list, so both change with any member,
 * subscriber, owner, title, nesting or archive edit: this runs after every write (main.tsx).
 */
export function invalidateMentionCandidates(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: commentKeys.all, predicate: (q) => q.queryKey[2] === "candidates" || q.queryKey[2] === "refCandidates" });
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

/**
 * Puts a written comment into the open sheet's page cache: replaced where it is, else appended to
 * the latest page. The cache is keyed by the SHEET's task, but on a parent's merged thread the
 * comment itself may sit on a sub-task, so the caller passes the page's task id; the page's header
 * count takes the result's thread total (which is just the task's own count on a sub-task page),
 * while the per-task DTO caches keep the commenting task's own count.
 */
function storeComment(qc: QueryClient, pageTaskId: number, result: TaskCommentResultDTO) {
  const { comment, commentCount, threadCommentCount } = result;
  qc.setQueryData<Pages>(commentKeys.task(pageTaskId), (data) => {
    if (!data) return data;
    const present = data.pages.some((p) => p.comments.some((c) => c.id === comment.id));
    const pages = data.pages.map((p, i) => ({
      ...p,
      commentCount: threadCommentCount,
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

/**
 * A comment write changes an expanded card's newest-comment line (Phase 6.21). The sheet's page
 * cache is patched in place; the card lists refetch, exactly as live sync makes the other viewers'
 * lists refetch for the same write.
 */
function invalidateCardLists(qc: QueryClient): void {
  for (const queryKey of [phaseKeys.all, backlogKey, ["tasks"], ["personal-tasks"]]) void qc.invalidateQueries({ queryKey });
}

export function usePostComment(taskId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => endpoints.postComment(taskId, body),
    onSuccess: (result) => {
      storeComment(qc, taskId, result);
      invalidateCardLists(qc);
    },
  });
}

/** Editing from a parent's merged page: `pageTaskId` is the sheet open, not the comment's task. */
export function useEditComment(pageTaskId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: string }) => endpoints.editComment(id, body),
    onSuccess: (result) => {
      storeComment(qc, pageTaskId, result);
      invalidateCardLists(qc);
    },
  });
}

/** Deleting from a parent's merged page: `pageTaskId` is the sheet open, not the comment's task. */
export function useDeleteComment(pageTaskId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.deleteComment(id),
    onSuccess: (result) => {
      storeComment(qc, pageTaskId, result);
      invalidateCardLists(qc);
    },
  });
}

/**
 * Marks the task's thread read: a parent's own comments plus its non-archived sub-tasks' (and the
 * mention notifications about them). The result's summaries list every card whose dot changed, so
 * each is patched to the server's answer — a parent read clears its sub-tasks, a sub-task read can
 * leave the parent's dot on when another sub-task is still unread.
 */
export function useMarkCommentsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: number) => endpoints.markCommentsRead(taskId),
    onSuccess: (result) => {
      for (const s of result.summaries) patchTaskCaches(qc, s.taskId, { hasUnreadComments: s.hasUnreadComments });
      if (result.notificationsRead > 0) void qc.invalidateQueries({ queryKey: notificationKeys.all });
    },
  });
}
