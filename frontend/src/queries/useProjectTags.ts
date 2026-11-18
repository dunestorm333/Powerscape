import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ProjectDetailDTO,
  ProjectListDTO,
  ProjectTagCreateInput,
  ProjectTagDTO,
  ProjectTagUpdateInput,
} from "@powerscape/shared";
import { endpoints, type ProjectTagsResult } from "../api/endpoints";
import { sortTags } from "../lib/tags";
import { projectKeys } from "./useProjects";

/** All workspace project tags (a list of their own, separate from task tags). */
export const projectTagKeys = { all: ["project-tags"] as const };

export function useProjectTags() {
  return useQuery({ queryKey: projectTagKeys.all, queryFn: endpoints.projectTags, staleTime: 60_000 });
}

export function useCreateProjectTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProjectTagCreateInput) => endpoints.createProjectTag(input),
    onSuccess: (tag) => qc.setQueryData<ProjectTagDTO[]>(projectTagKeys.all, (old) => sortTags([...(old ?? []), tag])),
    onSettled: () => qc.invalidateQueries({ queryKey: projectTagKeys.all }),
  });
}

/** A tag's colour and removal show wherever a project carries it, so refresh the project caches too. */
export function useUpdateProjectTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: ProjectTagUpdateInput & { id: number }) => endpoints.updateProjectTag(id, input),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: projectTagKeys.all }), qc.invalidateQueries({ queryKey: projectKeys.all })]),
  });
}

export function useDeleteProjectTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.deleteProjectTag(id),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: projectTagKeys.all }), qc.invalidateQueries({ queryKey: projectKeys.all })]),
  });
}

/** The tag set a write will leave: `primaryTagId` omitted keeps the current primary while it is still tagged, else the earliest. */
export function nextTagState(
  current: { primaryTagId: number | null },
  tagIds: readonly number[],
  primaryTagId?: number | null,
): ProjectTagsResult {
  const primary =
    primaryTagId !== undefined && primaryTagId !== null && tagIds.includes(primaryTagId)
      ? primaryTagId
      : current.primaryTagId !== null && tagIds.includes(current.primaryTagId)
        ? current.primaryTagId
        : (tagIds[0] ?? null);
  return { tagIds: [...tagIds], primaryTagId: primary };
}

function useProjectTagWrite<V extends { projectId: number }>(
  write: (vars: V) => Promise<ProjectTagsResult>,
  expected: (vars: V, current: { tagIds: number[]; primaryTagId: number | null }) => ProjectTagsResult,
) {
  const qc = useQueryClient();
  const patch = (projectId: number, state: ProjectTagsResult) => {
    const colour = qc.getQueryData<ProjectTagDTO[]>(projectTagKeys.all)?.find((t) => t.id === state.primaryTagId)?.color;
    const apply = <P extends { tagIds: number[]; primaryTagId: number | null; color: string | null }>(p: P): P => ({
      ...p,
      ...state,
      color: state.primaryTagId === null ? null : (colour ?? p.color),
    });
    qc.setQueryData<ProjectListDTO>(projectKeys.list(), (d) => d && { ...d, projects: d.projects.map((p) => (p.id === projectId ? apply(p) : p)) });
    qc.setQueryData<ProjectDetailDTO>(projectKeys.detail(projectId), (d) => d && { ...d, project: apply(d.project) });
  };
  return useMutation({
    mutationFn: write,
    onMutate: async (vars: V) => {
      const { projectId } = vars;
      await Promise.all([qc.cancelQueries({ queryKey: projectKeys.list() }), qc.cancelQueries({ queryKey: projectKeys.detail(projectId) })]);
      const list = qc.getQueryData<ProjectListDTO>(projectKeys.list());
      const detail = qc.getQueryData<ProjectDetailDTO>(projectKeys.detail(projectId));
      const current = detail?.project ?? list?.projects.find((p) => p.id === projectId);
      if (current) patch(projectId, expected(vars, current));
      return { projectId, list, detail };
    },
    onError: (_err, _vars, ctx) => {
      if (!ctx) return;
      if (ctx.list) qc.setQueryData(projectKeys.list(), ctx.list);
      if (ctx.detail) qc.setQueryData(projectKeys.detail(ctx.projectId), ctx.detail);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: projectKeys.all }),
  });
}

/** Replaces a project's tags (and optionally its primary tag), updating the cached project straight away. */
export function useSetProjectTags() {
  return useProjectTagWrite<{ projectId: number; tagIds: number[]; primaryTagId?: number | null }>(
    ({ projectId, tagIds, primaryTagId }) => endpoints.setProjectTags(projectId, primaryTagId === undefined ? { tagIds } : { tagIds, primaryTagId }),
    ({ tagIds, primaryTagId }, current) => nextTagState(current, tagIds, primaryTagId),
  );
}

/** Adds one tag to a project (the drag and drop path); a project with no tags takes it as primary. */
export function useAddProjectTag() {
  return useProjectTagWrite<{ projectId: number; tagId: number }>(
    ({ projectId, tagId }) => endpoints.addProjectTag(projectId, { tagId }),
    ({ tagId }, current) => nextTagState(current, current.tagIds.includes(tagId) ? current.tagIds : [...current.tagIds, tagId]),
  );
}
