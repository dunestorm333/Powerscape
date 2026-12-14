import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { BacklogTaskCreateInput } from "@powerscape/shared";
import { endpoints } from "../api/endpoints";
import { useUiStore } from "../stores/uiStore";
import { phaseKeys, pinnedKey } from "./usePhases";
import { projectKeys } from "./useProjects";
import { overviewKeys } from "./useOverview";
import { dashboardKeys } from "./useDashboard";
import { errorMessage } from "../api/client";
import { invalidateActivity } from "./useActivity";
import { tagKeys } from "./useTags";
import { teamBoardKey } from "./useTeamBoard";

/** The workspace's backlog: one phase and every task in it, in the shared order. */
export const backlogKey = ["backlog"] as const;

export function useBacklog() {
  return useQuery({ queryKey: backlogKey, queryFn: endpoints.backlog, staleTime: 15_000 });
}

/** A backlog write touches the backlog, Pinned, search and the overview. */
function invalidateBacklog(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: backlogKey }),
    qc.invalidateQueries({ queryKey: phaseKeys.all }),
    qc.invalidateQueries({ queryKey: projectKeys.all }),
    qc.invalidateQueries({ queryKey: ["tasks"] }),
    qc.invalidateQueries({ queryKey: pinnedKey }),
    qc.invalidateQueries({ queryKey: ["personal-project"] }),
    qc.invalidateQueries({ queryKey: teamBoardKey }),
    qc.invalidateQueries({ queryKey: overviewKeys.team }),
    qc.invalidateQueries({ queryKey: dashboardKeys.all }),
    // A move maps the task's tags into the destination's list, creating missing ones there.
    qc.invalidateQueries({ queryKey: tagKeys.all }),
  ]);
}

/** Toast with Undo for a backlog write. */
export function useBacklogToast() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return (message: string, batchId?: string | null) =>
    toast({
      message,
      action: batchId
        ? {
            label: "Undo",
            onClick: () => {
              endpoints
                .undo(batchId)
                .catch((err) => toast({ message: errorMessage(err), tone: "error" }))
                .finally(() => void Promise.all([invalidateBacklog(qc), invalidateActivity(qc)]));
            },
          }
        : undefined,
    });
}

export function useCreateBacklogTask() {
  const qc = useQueryClient();
  const toast = useBacklogToast();
  return useMutation({
    mutationFn: (input: BacklogTaskCreateInput) => endpoints.createBacklogTask(input),
    onSuccess: (task) => toast(`Added “${task.title}”`, task.batchId),
    onSettled: () => invalidateBacklog(qc),
  });
}

/** Moves any editable task into the backlog. */
export function useMoveToBacklog() {
  const qc = useQueryClient();
  const toast = useBacklogToast();
  return useMutation({
    mutationFn: ({ id }: { id: number }) => endpoints.moveTaskToBacklog(id),
    onSuccess: (task) => toast(`Moved “${task.title}” to the backlog`, task.batchId),
    onSettled: () => invalidateBacklog(qc),
  });
}

/** Saves the workspace-wide grid order. */
export function useReorderBacklog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskIds: number[]) => endpoints.reorderBacklog(taskIds),
    onSettled: () => invalidateBacklog(qc),
  });
}

export { invalidateBacklog };
