import { ZOOM_LABELS, ZOOM_LEVELS } from "../../lib/timelineScale";
import { useUiStore } from "../../stores/uiStore";
import { PILL_GROUP, PILL_ITEM } from "../shared/ui";

/**
 * The roadmap's Zoom pill (§2.1, Phase 6.11): week · month · quarter · half-year, finest to
 * coarsest left to right. It keeps the shared pill style and radiogroup role of the header rules
 * (AGENTS.md), wraps with the actions pill when the view is narrow (its parent lays them out), and
 * labels each level in full — the raw value reads badly for "half", so `ZOOM_LABELS` carries
 * "Half-year". The choice is session-only in `uiStore`, unlike the move lock.
 */
export function ZoomPill() {
  const zoom = useUiStore((s) => s.zoom);
  const setZoom = useUiStore((s) => s.setZoom);
  return (
    <div role="radiogroup" aria-label="Zoom" className={`flex shrink-0 ${PILL_GROUP}`}>
      {ZOOM_LEVELS.map((z) => (
        <button
          key={z}
          type="button"
          role="radio"
          aria-checked={zoom === z}
          onClick={() => setZoom(z)}
          className={`${PILL_ITEM} ${zoom === z ? "bg-zinc-800 text-zinc-100" : "text-zinc-500 hover:text-zinc-200"}`}
        >
          {ZOOM_LABELS[z]}
        </button>
      ))}
    </div>
  );
}
