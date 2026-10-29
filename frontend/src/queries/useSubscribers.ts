import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { SubscriberRole, TaskSubscriberListDTO, TaskSubscriberSetInput } from "@powerscape/shared";
import { endpoints, type TaskSubscriberWriteDTO } from "../api/endpoints";
import { phaseKeys } from "./usePhases";

/*
 * Project subscribers (managed by project admins) and task-level overrides (editors), §2.5.
 * Project changes also refresh every task's resolved list, since tasks inherit from the project.
 */

export const taskSubscriberKeys = {
  all: ["taskSubscribers"] as const,
  task: (taskId: number) => ["taskSubscribers", taskId] as const,
};

function invalidateSubscribers(qc: QueryClient, projectId: number) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: phaseKeys.subscribers(projectId) }),
    qc.invalidateQueries({ queryKey: taskSubscriberKeys.all }),
  ]);
}

export function useSetSubscriber(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, role }: { userId: number; role: SubscriberRole }) => endpoints.setSubscriber(projectId, userId, role),
    onSettled: () => invalidateSubscribers(qc, projectId),
  });
}

export function useRemoveSubscriber(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: number) => endpoints.removeSubscriber(projectId, userId),
    onSettled: () => invalidateSubscribers(qc, projectId),
  });
}

export function useTaskSubscribers(taskId: number) {
  return useQuery({ queryKey: taskSubscriberKeys.task(taskId), queryFn: () => endpoints.taskSubscribers(taskId) });
}

function storeTaskList(qc: QueryClient, taskId: number, result: TaskSubscriberWriteDTO) {
  qc.setQueryData<TaskSubscriberListDTO>(taskSubscriberKeys.task(taskId), {
    effective: result.effective,
    overrides: result.overrides,
  });
}

export function useSetTaskSubscriber(taskId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TaskSubscriberSetInput) => endpoints.setTaskSubscriber(taskId, input),
    onSuccess: (result) => storeTaskList(qc, taskId, result),
  });
}

export function useRemoveTaskSubscriber(taskId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: number) => endpoints.removeTaskSubscriber(taskId, userId),
    onSuccess: (result) => storeTaskList(qc, taskId, result),
  });
}

/** Undo for a subscriber change: reverts the batch, then refreshes project and task lists. */
export function useSubscriberUndo(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (batchId: string) => endpoints.undo(batchId),
    onSettled: () => invalidateSubscribers(qc, projectId),
  });
}
