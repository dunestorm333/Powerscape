import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { workspaceCalendar, type WorkingCalendar, type WorkspaceSettingsDTO } from "@powerscape/shared";
import { endpoints } from "../api/endpoints";

export const workspaceSettingsKey = ["workspace-settings"] as const;

/** The workspace's settings (Settings > General). */
export function useWorkspaceSettings() {
  return useQuery({ queryKey: workspaceSettingsKey, queryFn: endpoints.workspaceSettings, staleTime: 60_000 });
}

/** Whether weekends are working days; false (the default) until the settings load. */
export function useWorkingWeekends(): boolean {
  return useWorkspaceSettings().data?.workingWeekends ?? false;
}

/** The calendar schedules use: Monday to Friday, or every day with working weekends. */
export function useWorkingCalendar(): WorkingCalendar {
  return workspaceCalendar(useWorkingWeekends());
}

export function useUpdateWorkspaceSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<WorkspaceSettingsDTO>) => endpoints.updateWorkspaceSettings(input),
    onSuccess: (settings) => qc.setQueryData(workspaceSettingsKey, settings),
    // Server-side schedule figures (a phase's escalation, for one) follow the calendar: refetch everything.
    onSettled: () => qc.invalidateQueries(),
  });
}
