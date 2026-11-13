import { useInfiniteQuery, type QueryClient } from "@tanstack/react-query";
import { endpoints } from "../api/endpoints";

/*
 * Activity logs (Phase 6.15): a task's or a project's history, newest first, 30 entries a page
 * with "Show older" fetching the next. Every write can add an entry, so the whole family is
 * invalidated after any mutation settles (main.tsx's MutationCache) and after a toast's Undo;
 * it is also refetched whenever a section mounts or the window regains focus.
 */

export const activityKeys = {
  all: ["activity"] as const,
  task: (taskId: number) => ["activity", "task", taskId] as const,
  project: (projectId: number, includeTasks: boolean) => ["activity", "project", projectId, { includeTasks }] as const,
};

export function invalidateActivity(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: activityKeys.all });
}

const live = { staleTime: 0, refetchOnWindowFocus: true, initialPageParam: undefined as string | undefined } as const;

export function useTaskActivity(taskId: number, opts: { enabled?: boolean } = {}) {
  return useInfiniteQuery({
    ...live,
    queryKey: activityKeys.task(taskId),
    queryFn: ({ pageParam }) => endpoints.taskActivity(taskId, { before: pageParam }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: opts.enabled ?? true,
  });
}

export function useProjectActivity(projectId: number, includeTasks: boolean, opts: { enabled?: boolean } = {}) {
  return useInfiniteQuery({
    ...live,
    queryKey: activityKeys.project(projectId, includeTasks),
    queryFn: ({ pageParam }) => endpoints.projectActivity(projectId, { before: pageParam, includeTasks }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: opts.enabled ?? true,
  });
}
