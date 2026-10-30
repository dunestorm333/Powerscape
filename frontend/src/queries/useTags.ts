import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PhaseListDTO, TagCreateInput, TagDTO, TagUpdateInput } from "@powerscape/shared";
import { endpoints } from "../api/endpoints";
import { patchTask } from "../lib/phaseCanvas";
import { sortTags } from "../lib/tags";
import { phaseKeys, pinnedKey } from "./usePhases";

/** All workspace tags. */
export const tagKeys = { all: ["tags"] as const };

export function useTags() {
  return useQuery({ queryKey: tagKeys.all, queryFn: endpoints.tags, staleTime: 60_000 });
}

export function useCreateTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TagCreateInput) => endpoints.createTag(input),
    onSuccess: (tag) => qc.setQueryData<TagDTO[]>(tagKeys.all, (old) => sortTags([...(old ?? []), tag])),
    onSettled: () => qc.invalidateQueries({ queryKey: tagKeys.all }),
  });
}

/** Tag changes show wherever a task carries the tag, so refresh every task-bearing cache. */
function invalidateTaskCaches(qc: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: phaseKeys.all }),
    qc.invalidateQueries({ queryKey: pinnedKey }),
    qc.invalidateQueries({ queryKey: ["personal-tasks"] }),
  ]);
}

export function useUpdateTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: TagUpdateInput & { id: number }) => endpoints.updateTag(id, input),
    onSettled: () => qc.invalidateQueries({ queryKey: tagKeys.all }),
  });
}

export function useDeleteTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.deleteTag(id),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: tagKeys.all }), invalidateTaskCaches(qc)]),
  });
}

/** Replaces a roadmap task's tags, updating the project's cached phase list straight away. */
export function useSetTaskTags(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, tagIds }: { taskId: number; tagIds: number[] }) => endpoints.setTaskTags(taskId, tagIds),
    onMutate: async ({ taskId, tagIds }) => {
      const key = phaseKeys.list(projectId);
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<PhaseListDTO>(key);
      if (previous) {
        // Linked cards share their tags: the other members change too.
        const members = previous.tasks.find((t) => t.id === taskId)?.linkedTaskIds ?? [];
        qc.setQueryData(key, [taskId, ...members].reduce((list, id) => patchTask(list, id, { tagIds }), previous));
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) qc.setQueryData(phaseKeys.list(projectId), context.previous);
    },
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: phaseKeys.list(projectId) }), qc.invalidateQueries({ queryKey: pinnedKey })]),
  });
}
