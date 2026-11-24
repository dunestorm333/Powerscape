import { kanbanFiltersSchema, roadmapFiltersSchema, type ViewFiltersDTO } from "@powerscape/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { endpoints } from "../api/endpoints";
import { NO_FILTERS, type KanbanFilterState } from "../lib/kanbanFilters";
import { NO_ROADMAP_FILTERS, type RoadmapFilterState } from "../lib/roadmapFilters";

export const viewFiltersKey = ["view-filters"] as const;

/** How long a change waits before it is saved, so a burst of clicks is one request. */
const SAVE_DELAY_MS = 400;

const KINDS = {
  kanban: { schema: kanbanFiltersSchema, none: NO_FILTERS },
  roadmap: { schema: roadmapFiltersSchema, none: NO_ROADMAP_FILTERS },
} as const;

type Kind = keyof typeof KINDS;
type FiltersOf<K extends Kind> = K extends "roadmap" ? RoadmapFilterState : KanbanFilterState;

/**
 * A view's filters, remembered for the user on the server so they come back on every visit and
 * device. `key` names the view (`viewFilterKey`); null while the view doesn't know it yet, which
 * shows no filters and saves nothing. Changes show at once and are saved shortly after; a saved
 * selection that no longer fits the shape reads as no filters.
 */
export function useViewFilters<K extends Kind>(key: string | null, kind: K): [FiltersOf<K>, (filters: FiltersOf<K>) => void] {
  const qc = useQueryClient();
  const { schema, none } = KINDS[kind];
  const { data } = useQuery({ queryKey: viewFiltersKey, queryFn: endpoints.viewFilters, staleTime: Infinity, retry: false });
  const saved = key === null ? undefined : data?.[key];
  const parsed = saved === undefined ? null : schema.safeParse(saved);
  // The latest change shows in the same render; the shared cache catches up a tick later.
  const [local, setLocal] = useState<{ key: string; filters: FiltersOf<K> } | null>(null);
  const filters = local && local.key === key ? local.filters : ((parsed?.success ? parsed.data : none) as FiltersOf<K>);

  const pending = useRef<{ key: string; filters: unknown } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    pending.current = null;
    if (!next) return;
    endpoints
      .saveViewFilters(next.key, next.filters)
      // Put it back in case a load that started before the change has since replaced it.
      .then(() => qc.setQueryData<ViewFiltersDTO>(viewFiltersKey, (old) => ({ ...old, [next.key]: next.filters })))
      .catch(() => undefined);
  }, [qc]);
  // Leaving the view saves straight away rather than dropping the last change.
  useEffect(() => flush, [flush, key]);

  const setFilters = useCallback(
    (next: FiltersOf<K>) => {
      if (key === null) return;
      setLocal({ key, filters: next });
      qc.setQueryData<ViewFiltersDTO>(viewFiltersKey, (old) => ({ ...old, [key]: next }));
      pending.current = { key, filters: next };
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [qc, key, flush],
  );
  return [filters, setFilters];
}
