import { useCallback, useEffect, useRef, useState } from "react";

/** How long a chain's glyph stays after the pointer leaves, so it can travel from the chain to the glyph. */
export const HOVER_LINGER_MS = 700;

/**
 * Which item (a chain) is hovered, lingering `ms` after the pointer leaves it so the pointer can
 * cross a gap or a card to reach its glyph. Hovering another item switches at once.
 */
export function useLingeringHover<K>(ms = HOVER_LINGER_MS): [K | null, (key: K, on: boolean) => void] {
  const [hovered, setHovered] = useState<K | null>(null);
  const leave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hover = useCallback(
    (key: K, on: boolean) => {
      if (leave.current) clearTimeout(leave.current);
      leave.current = null;
      if (on) setHovered(key);
      else leave.current = setTimeout(() => setHovered((h) => (h === key ? null : h)), ms);
    },
    [ms],
  );
  useEffect(
    () => () => {
      if (leave.current) clearTimeout(leave.current);
    },
    [],
  );
  return [hovered, hover];
}
