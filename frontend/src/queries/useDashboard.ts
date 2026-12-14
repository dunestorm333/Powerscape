import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { DashboardScope } from "@powerscape/shared";
import { endpoints } from "../api/endpoints";

/** The Home dashboard, one entry per scope; every data change and notification refreshes it. */
export const dashboardKeys = {
  all: ["dashboard"] as const,
  scope: (scope: DashboardScope) => ["dashboard", scope] as const,
};

export function useDashboard(scope: DashboardScope) {
  return useQuery({
    queryKey: dashboardKeys.scope(scope),
    queryFn: () => endpoints.dashboard(scope),
    staleTime: 30_000,
    // Switching scope keeps the old numbers on screen until the new ones arrive, so nothing flickers to empty.
    placeholderData: keepPreviousData,
  });
}
