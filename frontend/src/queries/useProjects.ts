import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  DependencyCreateInput,
  MemberAddInput,
  MemberDTO,
  ProjectChangeDTO,
  ProjectCreateInput,
  ProjectDetailDTO,
  ProjectListDTO,
  ProjectUpdateInput,
} from "@powerscape/shared";
import { endpoints } from "../api/endpoints";

export const projectKeys = {
  all: ["projects"] as const,
  list: () => [...projectKeys.all, "list"] as const,
  detail: (id: number) => [...projectKeys.all, "detail", id] as const,
  members: (id: number) => [...projectKeys.all, "members", id] as const,
};

export function useProjects() {
  return useQuery({ queryKey: projectKeys.list(), queryFn: endpoints.projects });
}

export function useProject(id: number) {
  return useQuery({ queryKey: projectKeys.detail(id), queryFn: () => endpoints.project(id) });
}

/**
 * Each project's members with edit rights (editors and admins, owners marked), for the roadmap's
 * expanded projects. Under projectKeys.all, so a member change refreshes them. Undefined while a
 * project's members load or fail to.
 */
export function useProjectEditors(projectIds: readonly number[]): ({ id: number; isOwner: boolean }[] | undefined)[] {
  return useQueries({
    queries: projectIds.map((id) => ({
      queryKey: projectKeys.members(id),
      queryFn: () => endpoints.members(id),
      staleTime: 30_000,
    })),
    combine: combineEditors,
  });
}

/** Every member's user id (owners included) of each project, from the cached member lists; fetched only while `enabled`. */
export function useProjectMemberIds(projectIds: readonly number[], enabled: boolean): (number[] | undefined)[] {
  return useQueries({
    queries: projectIds.map((id) => ({
      queryKey: projectKeys.members(id),
      queryFn: () => endpoints.members(id),
      staleTime: 30_000,
      enabled,
    })),
    combine: combineMemberIds,
  });
}

function combineMemberIds(results: { data?: MemberDTO[] }[]): (number[] | undefined)[] {
  return results.map((r) => r.data?.map((m) => m.userId));
}

// Module-level so TanStack Query keeps the combined result stable until a query changes.
function combineEditors(results: { data?: MemberDTO[] }[]): ({ id: number; isOwner: boolean }[] | undefined)[] {
  return results.map((r) =>
    r.data?.filter((m) => m.isOwner || m.role === "editor" || m.role === "admin").map((m) => ({ id: m.userId, isOwner: m.isOwner })),
  );
}

function useInvalidateProjects() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: projectKeys.all });
}

/** Writes date changes into the cached list straight away so bars animate without waiting for a refetch. */
export function useApplyDateChanges() {
  const qc = useQueryClient();
  return (changes: ProjectChangeDTO[]) => {
    qc.setQueryData<ProjectListDTO>(projectKeys.list(), (data) => {
      if (!data) return data;
      const byId = new Map(changes.map((c) => [c.projectId, c]));
      return {
        ...data,
        projects: data.projects.map((p) => {
          const c = byId.get(p.id);
          return c ? { ...p, startDate: c.newStart, predictedEndDate: c.newEnd } : p;
        }),
      };
    });
    // The open focus panel reads the project's detail entry: keep its dates in step too.
    for (const c of changes) {
      qc.setQueryData<ProjectDetailDTO>(projectKeys.detail(c.projectId), (d) =>
        d ? { ...d, project: { ...d.project, startDate: c.newStart, predictedEndDate: c.newEnd } } : d,
      );
    }
    // A project move also carries its phases and tasks (their dates changed on the server), so the
    // cached phase lists and task queries are out of date.
    if (changes.length > 0) {
      void qc.invalidateQueries({ queryKey: ["phases"] });
      void qc.invalidateQueries({ queryKey: ["tasks"] });
    }
  };
}

export function useCreateProject() {
  const invalidate = useInvalidateProjects();
  return useMutation({ mutationFn: (input: ProjectCreateInput) => endpoints.createProject(input), onSuccess: invalidate });
}

export function useUpdateProject(id: number) {
  const invalidate = useInvalidateProjects();
  return useMutation({
    mutationFn: (input: ProjectUpdateInput) => endpoints.updateProject(id, input),
    onSuccess: invalidate,
  });
}

export function useArchiveProject() {
  const invalidate = useInvalidateProjects();
  return useMutation({ mutationFn: (id: number) => endpoints.archiveProject(id), onSuccess: invalidate });
}

export function useAddDependency(successorId: number) {
  const invalidate = useInvalidateProjects();
  const apply = useApplyDateChanges();
  return useMutation({
    mutationFn: (input: DependencyCreateInput) => endpoints.addDependency(successorId, input),
    onSuccess: (result) => {
      apply(result.changes);
      return invalidate();
    },
  });
}

export function useRemoveDependency(projectId: number) {
  const invalidate = useInvalidateProjects();
  return useMutation({
    mutationFn: (depId: number) => endpoints.removeDependency(projectId, depId),
    onSuccess: invalidate,
  });
}

/** Links two projects from the roadmap (a dragged chain): `predecessorId` → `successorId`, finish → start. */
export function useLinkProjects() {
  const invalidate = useInvalidateProjects();
  const apply = useApplyDateChanges();
  return useMutation({
    mutationFn: ({ successorId, predecessorId }: { successorId: number; predecessorId: number }) =>
      endpoints.addDependency(successorId, { predecessorId }),
    onSuccess: (result) => {
      apply(result.changes);
      return invalidate();
    },
  });
}

/** Removes a project link from the roadmap. */
export function useUnlinkProjects() {
  const invalidate = useInvalidateProjects();
  return useMutation({
    mutationFn: ({ projectId, dependencyId }: { projectId: number; dependencyId: number }) =>
      endpoints.removeDependency(projectId, dependencyId),
    onSuccess: invalidate,
  });
}

export function useAddMember(projectId: number) {
  const invalidate = useInvalidateProjects();
  return useMutation({
    mutationFn: (input: MemberAddInput) => endpoints.addMember(projectId, input),
    onSuccess: invalidate,
  });
}

/** Adds a member to any project by id (the roadmap drop path); a current member keeps their role. */
export function useAddProjectMember() {
  const invalidate = useInvalidateProjects();
  return useMutation({
    mutationFn: ({ projectId, userId }: { projectId: number; userId: number }) =>
      endpoints.addMember(projectId, { userId, role: "editor", keepExisting: true }),
    onSuccess: invalidate,
  });
}

export function useRemoveMember(projectId: number) {
  const invalidate = useInvalidateProjects();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, reassignTo }: { userId: number; reassignTo?: number }) => endpoints.removeMember(projectId, userId, reassignTo),
    onSuccess: () => {
      invalidate();
      // Reassigned tasks change owner in the phase lists and on the boards.
      void qc.invalidateQueries({ queryKey: ["phases"] });
    },
  });
}

export function useUndo() {
  const invalidate = useInvalidateProjects();
  const apply = useApplyDateChanges();
  return useMutation({
    mutationFn: (batchId: string) => endpoints.undo(batchId),
    onSuccess: (result) => {
      apply(result.changes);
      return invalidate();
    },
  });
}
