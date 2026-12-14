import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { TaskMoveToBoardInput, TaskMoveToRoadmapInput, TaskMoveToTeamBoardInput } from "@powerscape/shared";
import { errorMessage } from "../api/client";
import { endpoints } from "../api/endpoints";
import { useUiStore } from "../stores/uiStore";
import { phaseKeys, pinnedKey } from "./usePhases";
import { projectKeys } from "./useProjects";
import { overviewKeys } from "./useOverview";
import { dashboardKeys } from "./useDashboard";
import { backlogKey } from "./useBacklog";
import { teamBoardKey } from "./useTeamBoard";
import { invalidateActivity } from "./useActivity";
import { tagKeys } from "./useTags";

/** The signed-in user's hidden personal project: the data behind the /board phase canvas. */
export const personalProjectKey = ["personal-project"] as const;

export function usePersonalProject(opts: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: personalProjectKey, queryFn: endpoints.personalProject, enabled: opts.enabled ?? true });
}

/** A move touches two projects (and Pinned, search and the team overview), so refresh broadly. */
export function invalidateMoves(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: phaseKeys.all }),
    qc.invalidateQueries({ queryKey: projectKeys.all }),
    qc.invalidateQueries({ queryKey: ["tasks"] }),
    qc.invalidateQueries({ queryKey: pinnedKey }),
    qc.invalidateQueries({ queryKey: personalProjectKey }),
    qc.invalidateQueries({ queryKey: overviewKeys.team }),
    qc.invalidateQueries({ queryKey: dashboardKeys.all }),
    qc.invalidateQueries({ queryKey: backlogKey }),
    qc.invalidateQueries({ queryKey: teamBoardKey }),
    // A move maps the task's tags into the destination's list, creating missing ones there.
    qc.invalidateQueries({ queryKey: tagKeys.all }),
  ]);
}

/** Toast for a move: Undo when the server recorded an undoable batch, else a link to where it went. */
function useMoveToast() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return (message: string, batchId: string | null, openTo: () => void) =>
    toast({
      message,
      action: batchId
        ? {
            label: "Undo",
            onClick: () => {
              endpoints
                .undo(batchId)
                .catch((err) => toast({ message: errorMessage(err), tone: "error" }))
                .finally(() => void Promise.all([invalidateMoves(qc), invalidateActivity(qc)]));
            },
          }
        : { label: "Open", onClick: openTo },
    });
}

/** Moves a roadmap task (with its sub-tasks) to the user's personal board. */
export function useMoveToBoard() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useMoveToast();
  return useMutation({
    mutationFn: ({ id, input }: { id: number; input?: TaskMoveToBoardInput }) => endpoints.moveTaskToBoard(id, input),
    onSuccess: (task) => toast(`Moved "${task.title}" to your board`, task.batchId, () => void navigate({ to: "/board", search: { task: task.id } })),
    onSettled: () => invalidateMoves(qc),
  });
}

/** Moves a task (with its sub-tasks) onto the current workspace's Team Board. */
export function useMoveToTeamBoard() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useMoveToast();
  const showError = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ id, input }: { id: number; input?: TaskMoveToTeamBoardInput }) => endpoints.moveTaskToTeamBoard(id, input),
    onSuccess: (task) => toast(`Moved "${task.title}" to the Team Board`, task.batchId, () => void navigate({ to: "/team-board", search: { task: task.id } })),
    onError: (err) => showError({ message: errorMessage(err), tone: "error" }),
    onSettled: () => invalidateMoves(qc),
  });
}

/** Moves a personal-board task (with its sub-tasks) into a roadmap project's phase. */
export function useMoveToRoadmap() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useMoveToast();
  return useMutation({
    mutationFn: ({ id, input }: { id: number; input: TaskMoveToRoadmapInput; projectName: string }) => endpoints.moveTaskToRoadmap(id, input),
    onSuccess: (task, { projectName }) =>
      toast(`Moved "${task.title}" to ${projectName}`, task.batchId, () =>
        void navigate({ to: "/projects/$projectId/tasks/$taskId", params: { projectId: String(task.projectId), taskId: String(task.id) } }),
      ),
    onSettled: () => invalidateMoves(qc),
  });
}
