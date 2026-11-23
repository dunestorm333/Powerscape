import type { SearchScope } from "@powerscape/shared";
import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { endpoints } from "../api/endpoints";
import { chipCompletion, chipIds, chipPriorities, debounce, parseSearch, scopeChips, SEARCH_PRIORITY_KEY, type SearchChip } from "../lib/search";

export const SEARCH_DEBOUNCE_MS = 200;

/** The value after it has stopped changing for `ms`. */
export function useDebouncedValue<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const set = debounce(setDebounced, ms);
    set(value);
    return set.cancel;
  }, [value, ms]);
  return debounced;
}

/**
 * Searches as you type; an empty query does not hit the server unless the chips narrow it. The
 * chips only ever filter these results — no view's filters change because of them.
 */
export function useSearch(input: string, scope: SearchScope, chips: readonly SearchChip[] = []) {
  const q = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);
  // A leading @ & % ! limits the search to members, tags, projects or tasks and may leave the term empty.
  const parsed = parseSearch(q);
  const { kind } = parsed;
  // A lone "$" is a priority filter waiting for its letter, not something to search for.
  const term = parsed.term === SEARCH_PRIORITY_KEY ? "" : parsed.term;
  const active = scopeChips(chips, scope);
  const owners = chipIds(active, "members");
  const tags = chipIds(active, "tags");
  const projects = chipIds(active, "projects");
  const phases = chipIds(active, "phases");
  const completion = chipCompletion(active);
  const priorities = chipPriorities(active);
  const narrowed = active.length > 0;
  const query = useQuery({
    queryKey: ["search", scope, term, kind, owners, tags, projects, phases, completion, priorities],
    queryFn: () => endpoints.search({ q: term, scope, kinds: kind ? [kind] : [], owners, tags, projects, phases, completion: completion ?? undefined, priorities }),
    enabled: term.length > 0 || kind !== null || narrowed,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
  return { ...query, q, pending: input.trim() !== q };
}
