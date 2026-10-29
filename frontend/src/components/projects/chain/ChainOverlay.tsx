import { useEffect, useState } from "react";
import { useCanvas } from "../canvasContext";
import { ChainDrag } from "./ChainDrag";

/**
 * ChainOverlay renders the animated chain during dragging and handles
 * drop target detection. It determines which phase column the pointer
 * is over and dispatches a confirmation event when dropped on a valid phase.
 */
export function ChainOverlay() {
  const c = useCanvas();
  const [pointerX, setPointerX] = useState(0);
  const [pointerY, setPointerY] = useState(0);

  const isDragging = c.chainSource !== null;

  // Update pointer position as it moves (for chain rendering).
  useEffect(() => {
    if (!isDragging) return;

    function onPointerMove(e: PointerEvent) {
      setPointerX(e.clientX);
      setPointerY(e.clientY);
    }

    document.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => document.removeEventListener("pointermove", onPointerMove);
  }, [isDragging]);

  // Handle pointer up: determine if we dropped on a valid phase.
  useEffect(() => {
    if (!isDragging) return;

    function onPointerUp(e: PointerEvent) {
      if (!c.chainSource) return;

      // Find which phase column the pointer is over.
      const elements = document.elementsFromPoint(e.clientX, e.clientY);
      let targetPhase: import("@powerscape/shared").PhaseDTO | undefined;

      for (const el of elements) {
        const col = el.closest<HTMLElement>("[data-phase-col]");
        if (col) {
          const phaseId = Number(col.dataset.phaseCol);
          targetPhase = c.phases.find((p) => p.id === phaseId);
          break;
        }
      }

      if (targetPhase) {
        const sourcePhase = c.phases.find((p) => p.id === c.chainSource!.phaseId);
        if (sourcePhase) {
          // Check if this is a valid target (not self, no cycle, no duplicate).
          const existingAsSource = new Set(
            c.dependencies.filter((d) => d.sourcePhaseId === c.chainSource!.phaseId).map((d) => d.targetPhaseId),
          );
          const edges = c.dependencies.map((d) => ({
            sourceProjectId: d.sourcePhaseId,
            targetProjectId: d.targetPhaseId,
          }));
          // wouldCreateCycle is imported from @powerscape/shared in PhaseCanvas.
          // We need to re-import it here since it's not in CanvasApi.
          const cycle = wouldCreateCycleStatic(edges, targetPhase.id, c.chainSource!.phaseId);

          if (!cycle && targetPhase.id !== c.chainSource!.phaseId && !existingAsSource.has(targetPhase.id)) {
            // Valid drop: dispatch confirmation event.
            document.dispatchEvent(
              new CustomEvent("chain-link-confirm", {
                detail: { sourcePhase, targetPhase },
              }),
            );
          }
        }
      }

      // Clear the chain (retract).
      c.setChainSource(null);
      c.setChainTarget(null);
    }

    document.addEventListener("pointerup", onPointerUp);
    return () => document.removeEventListener("pointerup", onPointerUp);
  }, [isDragging, c.chainSource, c.phases, c.dependencies, c]);

  if (!isDragging) return null;

  return (
    <svg
      className="pointer-events-none absolute inset-0"
      style={{ width: "100%", height: "100%", overflow: "visible" }}
      aria-hidden
    >
      <ChainDrag pointerX={pointerX} pointerY={pointerY} />
    </svg>
  );
}

// Simple cycle check for the chain overlay (mirrors the shared version).
function wouldCreateCycleStatic(
  edges: { sourceProjectId: number; targetProjectId: number }[],
  newTargetId: number,
  newSourceId: number,
): boolean {
  // Check: would adding newSourceId -> newTargetId create a cycle?
  // We need to check if newTargetId can reach newSourceId through existing edges.
  const adj = new Map<number, number[]>();
  for (const { sourceProjectId, targetProjectId } of edges) {
    if (!adj.has(sourceProjectId)) adj.set(sourceProjectId, []);
    adj.get(sourceProjectId)!.push(targetProjectId);
  }
  // BFS from newTargetId to see if we can reach newSourceId.
  const visited = new Set<number>();
  const queue = [newTargetId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === newSourceId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of adj.get(current) ?? []) {
      if (!visited.has(next)) queue.push(next);
    }
  }
  return false;
}
