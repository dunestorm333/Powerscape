import { Link2 } from "lucide-react";
import type { PointerEvent } from "react";
import { useCanvas } from "../canvasContext";

/**
 * The chain-link handle on a phase column header (§3.6), for editors only: pressing and dragging
 * pulls a chain out of it to the phase that should wait on this one. The "Depends on…" picker
 * stays the keyboard and screen-reader way to add a dependency, so the handle isn't focusable.
 */
export function ChainHandle({ phaseId }: { phaseId: number }) {
  const c = useCanvas();
  if (!c.canEdit) return null;
  const active = c.chain?.sourceId === phaseId;

  function onPointerDown(e: PointerEvent<HTMLSpanElement>) {
    if (e.button !== 0 || c.chain) return;
    e.preventDefault();
    c.startChain(phaseId, { x: e.clientX, y: e.clientY });
  }

  return (
    <span
      data-chain-handle={phaseId}
      title="Drag to a phase that waits on this one"
      aria-hidden
      onPointerDown={onPointerDown}
      className={`-mr-0.5 mt-0.5 shrink-0 cursor-grab touch-none rounded p-0.5 transition-colors active:cursor-grabbing ${
        active ? "bg-indigo-500/20 text-indigo-300" : "text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
      }`}
    >
      <Link2 size={14} />
    </span>
  );
}
