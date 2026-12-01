import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { endpoints } from "../api/endpoints";

export const archiveKey = ["archive"] as const;

/** Archived projects, phases and tasks, for the Archived page. */
export function useArchive() {
  return useQuery({ queryKey: archiveKey, queryFn: endpoints.archive, staleTime: 5_000 });
}

/**
 * Restoring or deleting touches boards, the roadmap, Pinned, search and the overview, so
 * everything is refetched.
 */
function useArchiveWrite<T>(run: (id: number) => Promise<T>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: run, onSettled: () => qc.invalidateQueries() });
}

export const useRestoreTask = () => useArchiveWrite(endpoints.restoreTask);
export const useDeleteArchivedTask = () => useArchiveWrite(endpoints.deleteArchivedTask);
export const useRestorePhase = () => useArchiveWrite(endpoints.restorePhase);
export const useDeleteArchivedPhase = () => useArchiveWrite(endpoints.deleteArchivedPhase);
export const useRestoreProject = () => useArchiveWrite(endpoints.restoreProject);
export const useDeleteArchivedProject = () => useArchiveWrite(endpoints.deleteArchivedProject);
