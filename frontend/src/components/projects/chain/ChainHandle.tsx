import { Link2 } from "lucide-react";
import { useRef, type PointerEvent } from "react";
import { useCanvas } from "../canvasContext";

/**
 * A chain-link handle on a phase column header (§3.6).
 * Shown to editors only (viewers see links but no handles).
 * On pointer down, starts a chain that follows the pointer.
 */
export function ChainHandle({ phaseId }: { phaseId: number }) {
  const c = useCanvas();
  const btnRef = useRef<HTMLButtonElement>(null);

  if (!c.canEdit) return null;

  function onPointerDown(e: PointerEvent) {
    // Only the primary button starts the chain (mouse left-click, pen, touch).
    if (e.button !== 0) return;
    e.preventDefault();
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Anchor the chain at the handle's position.
    c.setChainSource({ phaseId, pointerX: rect.right, pointerY: rect.top + rect.height / 2 });
  }

  function onPointerUp(e: PointerEvent) {
    if (c.chainSource?.phaseId === phaseId) {
      e.preventDefault();
      c.setChainSource(null);
    }
  }

  return (
    <button
      ref={btnRef}
      type="button"
      aria-label="Drag to link this phase to another"
      title="Drag to a phase that waits on this one"
      className="shrink-0 cursor-grab text-zinc-500 hover:text-zinc-200 active:cursor-grabbing"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      tabIndex={-1}
    >
      <Link2 size={14} />
    </button>
  );
}
