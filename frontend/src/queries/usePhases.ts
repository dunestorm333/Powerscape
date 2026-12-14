import { useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { PhaseCreateInput, PhaseListDTO, PhaseScheduleInput, PhaseUpdateInput, TaskCreateInput, TaskDTO, TaskNestInput, TaskPromoteInput, TaskUpdateInput } from "@powerscape/shared";
import { errorMessage } from "../api/client";
import { endpoints, type PhaseDeleteChoice, type PhaseWriteResultDTO } from "../api/endpoints";
import { moveSubtaskInList, moveTaskInList, patchTask, removeTask, reorderPhasesInList } from "../lib/phaseCanvas";
import { useUiStore } from "../stores/uiStore";
import { dashboardKeys } from "./useDashboard";
import { projectKeys, useApplyDateChanges } from "./useProjects";

/*
 * Phases and their tasks for the focus view's phase canvas. One query per project
 * (GET /api/projects/:id/phases returns phases, dependencies, tasks and progress together), so
 * every task write updates or invalidates that single cache entry. Writes also invalidate the
 * project queries, so the roadmap behind the panel stays in sync.
 */

export const phaseKeys = {
  all: ["phases"] as const,
  list: (projectId: number) => [...phaseKeys.all, projectId] as const,
  subscribers: (projectId: number) => ["subscribers", projectId] as const,
};

/** The signed-in user's Pinned list (tasks in Do), shown at the top of the sidebar. */
export const pinnedKey = ["tasks", "pinned"] as const;

export function usePinnedTasks() {
  return useQuery({ queryKey: pinnedKey, queryFn: endpoints.pinnedTasks, staleTime: 30_000 });
}

export function usePhaseList(projectId: number) {
  return useQuery({ queryKey: phaseKeys.list(projectId), queryFn: () => endpoints.phases(projectId) });
}

export interface PhaseListState {
  data: PhaseListDTO | undefined;
  isError: boolean;
}

/**
 * Phase lists for the roadmap's expanded projects only, sharing the focus view's cache entries
 * (so task edits in the panel show on the sub-bars). Briefly cached so re-expanding is instant.
 */
export function usePhaseLists(projectIds: readonly number[]): PhaseListState[] {
  return useQueries({
    queries: projectIds.map((id) => ({
      queryKey: phaseKeys.list(id),
      queryFn: () => endpoints.phases(id),
      staleTime: 30_000,
    })),
    combine: combinePhaseLists,
  });
}

// Module-level so TanStack Query keeps the combined result stable until a query changes.
function combinePhaseLists(results: { data?: PhaseListDTO; isError: boolean }[]): PhaseListState[] {
  return results.map((r) => ({ data: r.data, isError: r.isError }));
}

export function useProjectSubscribers(projectId: number, enabled = true) {
  return useQuery({ queryKey: phaseKeys.subscribers(projectId), queryFn: () => endpoints.subscribers(projectId), enabled });
}

export function invalidateProject(qc: QueryClient, projectId: number) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: phaseKeys.list(projectId) }),
    // The Team Board shows other projects' phases, so their lists (and the board's) may have moved too.
    qc.invalidateQueries({ queryKey: phaseKeys.all }),
    qc.invalidateQueries({ queryKey: projectKeys.all }),
    qc.invalidateQueries({ queryKey: ["tasks"] }),
    qc.invalidateQueries({ queryKey: pinnedKey }),
    // Home sums up tasks and phases, so an edit (e.g. in the panel opened over it) shows there too.
    qc.invalidateQueries({ queryKey: dashboardKeys.all }),
  ]);
}

/**
 * Optimistic-update plumbing: cancel in-flight fetches, apply `edit` to the cached list and
 * return the previous value for rollback.
 */
async function applyOptimistic(qc: QueryClient, projectId: number, edit: (list: PhaseListDTO) => PhaseListDTO) {
  const key = phaseKeys.list(projectId);
  await qc.cancelQueries({ queryKey: key });
  const previous = qc.getQueryData<PhaseListDTO>(key);
  if (previous) qc.setQueryData(key, edit(previous));
  return { previous };
}

function rollback(qc: QueryClient, projectId: number, context: { previous?: PhaseListDTO } | undefined) {
  if (context?.previous) qc.setQueryData(phaseKeys.list(projectId), context.previous);
}

/** Undoes a phase/task write by its audit batch, then refetches the panel and the roadmap. */
export function usePhaseUndo(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (batchId: string) => endpoints.undo(batchId),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

/**
 * Toast after a write, with Undo for its batch. Mentions phases shifted by the change and a phase
 * that now ends after the project (writes that the user confirmed first go through usePhaseShift).
 */
export function useWriteToast(projectId: number) {
  const toast = useUiStore((s) => s.toast);
  const undo = usePhaseUndo(projectId);
  return (message: string, result?: Pick<PhaseWriteResultDTO, "batchId"> & Partial<PhaseWriteResultDTO>) => {
    const shifted = result?.phaseChanges?.length ?? 0;
    const parts = [message];
    if (shifted > 0) parts.push(`${shifted} phase${shifted === 1 ? "" : "s"} shifted`);
    if (result?.exceedsProjectEnd) parts.push("a phase now ends after the project");
    if (result?.projectStartChange) parts.push(`project now starts ${result.projectStartChange.newStart}`);
    toast({
      message: parts.join(" · "),
      action: result?.batchId
        ? {
            label: "Undo",
            onClick: () =>
              undo.mutate(result.batchId, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) }),
          }
        : undefined,
    });
  };
}

// ---- Phases ----

export function useCreatePhase(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PhaseCreateInput) => endpoints.createPhase(projectId, input),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

export function useUpdatePhase(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: PhaseUpdateInput & { id: number }) => endpoints.updatePhase(id, input),
    onMutate: ({ id, ...input }) =>
      applyOptimistic(qc, projectId, (list) => ({
        ...list,
        phases: list.phases.map((p) => (p.id === id ? { ...p, ...input } : p)),
      })),
    onError: (_err, _vars, context) => rollback(qc, projectId, context),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

export function useReorderPhases(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (phaseIds: number[]) => endpoints.reorderPhases(projectId, phaseIds),
    onMutate: (phaseIds) => applyOptimistic(qc, projectId, (list) => reorderPhasesInList(list, phaseIds)),
    onError: (_err, _vars, context) => rollback(qc, projectId, context),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

export function useDeletePhase(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...choice }: { id: number } & PhaseDeleteChoice) => endpoints.deletePhase(id, choice),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

// ---- Tasks ----

export function useCreateTask(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    // On the Team Board a phase may belong to another project: the task is created there.
    mutationFn: (input: TaskCreateInput) => {
      const phase = qc.getQueryData<PhaseListDTO>(phaseKeys.list(projectId))?.phases.find((p) => p.id === input.phaseId);
      return endpoints.createTask(phase?.projectId ?? projectId, input);
    },
    onSettled: () => invalidateProject(qc, projectId),
  });
}

/** Copies a task with its sub-tasks (POST /api/tasks/:id/duplicate); the list is refetched. */
export function useDuplicateTask(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.duplicateTask(id),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

/**
 * Promotes a sub-task to a top-level task, placed after its parent or at `place` (POST
 * /api/tasks/:id/promote); one undoable batch.
 */
export function usePromoteTask(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, place }: { id: number; place?: TaskPromoteInput }) => endpoints.promoteTask(id, place),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

/** Makes a task a sub-task of another (POST /api/tasks/:id/nest); one undoable batch. */
export function useNestTask(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, parentId, orderIndex }: { id: number } & TaskNestInput) => endpoints.nestTask(id, { parentId, orderIndex }),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

/** The cached-list edit matching a task update, for optimistic UI. */
function optimisticTaskEdit(taskId: number, input: TaskUpdateInput) {
  return (list: PhaseListDTO): PhaseListDTO => {
    const current = list.tasks.find((t) => t.id === taskId);
    if (!current) return list;
    const { phaseId, orderIndex, ...fields } = input;
    let next = patchTask(list, taskId, { ...fields } as Partial<TaskDTO>);
    // Reopening a sub-task sends a Done parent back to Review.
    if (current.parentId !== null && current.status === "done" && input.status === "todo") {
      const parent = list.tasks.find((t) => t.id === current.parentId);
      if (parent?.status === "done") next = patchTask(next, parent.id, { status: "review" });
    }
    if (current.parentId !== null && orderIndex !== undefined) {
      // A sub-task only reorders among its siblings (and their mirrors on a linked task).
      next = moveSubtaskInList(next, taskId, orderIndex);
    } else if (phaseId !== undefined || orderIndex !== undefined) {
      next = moveTaskInList(next, taskId, phaseId ?? current.phaseId, orderIndex ?? Number.MAX_SAFE_INTEGER);
    }
    return next;
  };
}

/**
 * Edits a task: tick, reclassify, reassign, move/reorder, or a form save. Applied to the cache
 * straight away and rolled back if the server refuses it (e.g. the To-do gate's 409).
 */
export function useUpdateTask(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: number; input: TaskUpdateInput }) => endpoints.updateTask(id, input),
    onMutate: ({ id, input }) => applyOptimistic(qc, projectId, optimisticTaskEdit(id, input)),
    onError: (_err, _vars, context) => rollback(qc, projectId, context),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

/**
 * Moves a card to another phase of the Team Board, which may belong to another project (POST
 * /api/tasks/:id/team-board-move). Applied to the board's cache straight away, rolled back on refusal.
 */
export function useTeamBoardMove(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, phaseId, orderIndex }: { id: number; phaseId: number; orderIndex: number }) =>
      endpoints.moveTaskOnTeamBoard(id, { phaseId, orderIndex }),
    onMutate: ({ id, phaseId, orderIndex }) =>
      applyOptimistic(qc, projectId, (list) => {
        const moved = moveTaskInList(list, id, phaseId, orderIndex);
        // The card (and its sub-tasks) now belong to the phase's project.
        const target = list.phases.find((p) => p.id === phaseId)?.projectId;
        if (target === undefined) return moved;
        return { ...moved, tasks: moved.tasks.map((t) => (t.id === id || t.parentId === id ? { ...t, projectId: target } : t)) };
      }),
    onError: (_err, _vars, context) => rollback(qc, projectId, context),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

/** Links one of the Team Board's own phases to a project (POST /api/phases/:id/link). */
export function useLinkPhase(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, projectId: target, beforePhaseId }: { id: number; projectId: number; beforePhaseId?: number }) =>
      endpoints.linkPhase(id, beforePhaseId === undefined ? { projectId: target } : { projectId: target, beforePhaseId }),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

/** Takes a project's unscheduled phase back to the Team Board (POST /api/phases/:id/unlink). */
export function useUnlinkPhase(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, beforePhaseId }: { id: number; beforePhaseId?: number }) =>
      endpoints.unlinkPhase(id, beforePhaseId === undefined ? {} : { beforePhaseId }),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

// ---- Shifting phases and phase dependencies ----

/** Sets several phases' dates at once (their tasks' reminders move too, and dependents are pushed later). */
export function useSchedulePhases(projectId: number) {
  const qc = useQueryClient();
  const applyDates = useApplyDateChanges();
  return useMutation({
    mutationFn: (body: PhaseScheduleInput) => endpoints.schedulePhases(projectId, body),
    onSuccess: (result) => {
      // The dialog can set the project's own dates too: write them into the project caches at once.
      if (result.projectChanges && result.projectChanges.length > 0) applyDates(result.projectChanges);
    },
    onSettled: () => invalidateProject(qc, projectId),
  });
}

export function useAddPhaseDependency(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ phaseId, predecessorId }: { phaseId: number; predecessorId: number }) =>
      endpoints.addPhaseDependency(phaseId, predecessorId),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

export function useRemovePhaseDependency(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ phaseId, dependencyId }: { phaseId: number; dependencyId: number }) =>
      endpoints.removePhaseDependency(phaseId, dependencyId),
    onMutate: ({ dependencyId }) =>
      applyOptimistic(qc, projectId, (list) => ({
        ...list,
        dependencies: list.dependencies.filter((d) => d.id !== dependencyId),
      })),
    onError: (_err, _vars, context) => rollback(qc, projectId, context),
    onSettled: () => invalidateProject(qc, projectId),
  });
}

export function useDeleteTask(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.deleteTask(id),
    onSuccess: (_result, id) => {
      const previous = qc.getQueryData<PhaseListDTO>(phaseKeys.list(projectId));
      if (previous) qc.setQueryData(phaseKeys.list(projectId), removeTask(previous, id));
    },
    onSettled: () => invalidateProject(qc, projectId),
  });
}
