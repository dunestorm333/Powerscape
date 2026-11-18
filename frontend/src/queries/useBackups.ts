import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { endpoints } from "../api/endpoints";

export const backupsKey = ["backups"] as const;

/** The backups on the volume and the last run; polled while a run is going so its result appears. */
export function useBackups() {
  return useQuery({
    queryKey: backupsKey,
    queryFn: endpoints.backups,
    staleTime: 15_000,
    refetchInterval: (query) => (query.state.data?.running ? 2_000 : false),
  });
}

/** "Back up now". */
export function useRunBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: endpoints.runBackup,
    onSuccess: (status) => qc.setQueryData(backupsKey, status),
    onSettled: () => qc.invalidateQueries({ queryKey: backupsKey }),
  });
}
