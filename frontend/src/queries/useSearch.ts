import type { SearchScope } from "@powerscape/shared";
import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { endpoints } from "../api/endpoints";
import { debounce } from "../lib/search";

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

/** Searches as you type; an empty query does not hit the server. */
export function useSearch(input: string, scope: SearchScope) {
  const q = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);
  const query = useQuery({
    queryKey: ["search", scope, q],
    queryFn: () => endpoints.search(q, scope),
    enabled: q.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
  return { ...query, q, pending: input.trim() !== q };
}
