import { useQuery } from "@tanstack/react-query";
import { endpoints } from "../api/endpoints";

export const overviewKeys = { team: ["overview", "team"] as const };

export function useTeamOverview() {
  return useQuery({ queryKey: overviewKeys.team, queryFn: endpoints.teamOverview, staleTime: 30_000 });
}
