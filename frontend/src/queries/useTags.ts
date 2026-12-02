import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PhaseListDTO, TagCreateInput, TagDTO, TagUpdateInput } from "@powerscape/shared";
import { endpoints } from "../api/endpoints";
import { useBoardScope, type BoardScope } from "../lib/boardScope";
import { patchTask } from "../lib/phaseCanvas";
import { sortTags } from "../lib/tags";
import { phaseKeys, pinnedKey } from "./usePhases";

/**
 * Task tags: `all` is the current workspace's list, `personal` the user's own list for Personal Board.
 * The personal key sits under `all`, so invalidating `all` refreshes both.
 */
export const tagKeys = { all: ["tags"] as const, personal: ["tags", "personal"] as const };

/** The tag list a scope uses: the current workspace's, or the user's personal one. */
export function tagListKey(scope: BoardScope): readonly unknown[] {
  return scope === "personal" ? tagKeys.personal : tagKeys.all;
}

/**
 * The task tags of the view this renders in: the personal list on the Personal Board (see BoardScopeContext),
 * the current workspace's everywhere else. `scope` overrides the context.
 */
export function useTags(scope?: BoardScope) {
  const context = useBoardScope();
  const which = scope ?? context;
  return useQuery({
    queryKey: tagListKey(which),
    queryFn: which === "personal" ? endpoints.personalTags : endpoints.tags,
    staleTime: 60_000,
  });
}

/** Creates a tag in the view's list: the personal one on the Personal Board, the workspace's elsewhere. */
export function useCreateTag(scope?: BoardScope) {
  const context = useBoardScope();
  const which = scope ?? context;
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TagCreateInput) => endpoints.createTag(which === "personal" ? { ...input, scope: "personal" } : input),
    onSuccess: (tag) => qc.setQueryData<TagDTO[]>(tagListKey(which), (old) => sortTags([...(old ?? []), tag])),
    onSettled: () => qc.invalidateQueries({ queryKey: tagListKey(which) }),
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
      if (previous) qc.setQueryData(key, patchTask(previous, taskId, { tagIds }));
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) qc.setQueryData(phaseKeys.list(projectId), context.previous);
    },
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: phaseKeys.list(projectId) }), qc.invalidateQueries({ queryKey: pinnedKey })]),
  });
}
