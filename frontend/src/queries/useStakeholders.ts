import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { StakeholderRole, TaskStakeholderListDTO, TaskStakeholderSetInput } from "@powerscape/shared";
import { endpoints, type TaskStakeholderWriteDTO } from "../api/endpoints";
import { phaseKeys } from "./usePhases";

/*
 * Project stakeholders (managed by project admins) and task-level overrides (editors), §2.5.
 * Project changes also refresh every task's resolved list, since tasks inherit from the project.
 */

export const taskStakeholderKeys = {
  all: ["taskStakeholders"] as const,
  task: (taskId: number) => ["taskStakeholders", taskId] as const,
};

function invalidateStakeholders(qc: QueryClient, projectId: number) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: phaseKeys.stakeholders(projectId) }),
    qc.invalidateQueries({ queryKey: taskStakeholderKeys.all }),
  ]);
}

export function useSetStakeholder(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, role }: { userId: number; role: StakeholderRole }) => endpoints.setStakeholder(projectId, userId, role),
    onSettled: () => invalidateStakeholders(qc, projectId),
  });
}

export function useRemoveStakeholder(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: number) => endpoints.removeStakeholder(projectId, userId),
    onSettled: () => invalidateStakeholders(qc, projectId),
  });
}

export function useTaskStakeholders(taskId: number) {
  return useQuery({ queryKey: taskStakeholderKeys.task(taskId), queryFn: () => endpoints.taskStakeholders(taskId) });
}

function storeTaskList(qc: QueryClient, taskId: number, result: TaskStakeholderWriteDTO) {
  qc.setQueryData<TaskStakeholderListDTO>(taskStakeholderKeys.task(taskId), {
    effective: result.effective,
    overrides: result.overrides,
  });
}

export function useSetTaskStakeholder(taskId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TaskStakeholderSetInput) => endpoints.setTaskStakeholder(taskId, input),
    onSuccess: (result) => storeTaskList(qc, taskId, result),
  });
}

export function useRemoveTaskStakeholder(taskId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: number) => endpoints.removeTaskStakeholder(taskId, userId),
    onSuccess: (result) => storeTaskList(qc, taskId, result),
  });
}

/** Undo for a stakeholder change: reverts the batch, then refreshes project and task lists. */
export function useStakeholderUndo(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (batchId: string) => endpoints.undo(batchId),
    onSettled: () => invalidateStakeholders(qc, projectId),
  });
}
