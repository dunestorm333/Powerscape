import type { SearchScope } from "@powerscape/shared";
import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { endpoints } from "../api/endpoints";
import { debounce, parseSearch } from "../lib/search";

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

/** Searches as you type; an empty query does not hit the server unless members narrow it. */
export function useSearch(input: string, scope: SearchScope, owners: readonly number[] = []) {
  const q = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);
  // A leading @ # % ! limits the search to members, tags, projects or tasks and may leave the term empty.
  const { term, kind } = parseSearch(q);
  const query = useQuery({
    queryKey: ["search", scope, term, kind, owners],
    queryFn: () => endpoints.search(term, scope, owners, kind ? [kind] : []),
    enabled: term.length > 0 || kind !== null || owners.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
  return { ...query, q, pending: input.trim() !== q };
}
