import type { PhaseDTO, TaskDTO } from "@powerscape/shared";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { chainTargets } from "../../../lib/phaseDependencies";
import { phaseRefusal, taskAt, taskSnapPoint } from "../BlockerChains";
import type { CanvasApi, ChainDragState } from "../canvasContext";
import { centreOf, ChainDrag, idUnder, type ChainTargeting } from "../chain";
import type { useBlockerLinks } from "../SheetBlockers";

export interface ChainRun {
  key: number;
  sourceId: number;
  start: { x: number; y: number };
}

/**
 * The chain being dragged from a phase's handle, until its retract or connect animation ends.
 * Dropped on another phase, that phase waits for this one; dropped on a task, the task does.
 */
export function PhaseChainDrag({
  run,
  rows,
  phases,
  tasks,
  linkTargets,
  scrollRef,
  setChain,
  blockerLinks,
  addDependency,
  onEnd,
}: {
  run: ChainRun;
  rows: boolean;
  phases: PhaseDTO[];
  tasks: TaskDTO[];
  linkTargets: ReturnType<typeof chainTargets> | null;
  scrollRef: RefObject<HTMLDivElement | null>;
  setChain: Dispatch<SetStateAction<ChainDragState | null>>;
  blockerLinks: ReturnType<typeof useBlockerLinks>;
  addDependency: CanvasApi["addDependency"];
  /** The animation is over: the chain run ends. */
  onEnd: () => void;
}) {
  // A dragged chain hangs from the phase's handle and snaps to a header's title row, on the side
  // facing the handle. It can also land on a task, which then waits on the phase: task targets are
  // negated ids, so they never clash with a phase's.
  const phaseTargeting: ChainTargeting = {
    anchor: () => (run ? centreOf(`[data-chain-handle="${run.sourceId}"]`) : null),
    targetAt: (p) => {
      const task = taskAt(p);
      return task !== null ? -task : idUnder(p, "data-phase-col");
    },
    snapPoint: (id, from) => {
      if (id < 0) return taskSnapPoint(scrollRef.current, -id, from);
      const header = document.querySelector(`[data-phase-col="${id}"] header`);
      if (!header) return null;
      const r = header.getBoundingClientRect();
      if (rows) {
        // Rows are linked top to bottom: snap to the header's top edge below the handle, the row's bottom
        // edge above it, at the handle's own x so the chain hangs straight down (or up) rather than slanting.
        const rowBottom = header.parentElement?.getBoundingClientRect().bottom ?? r.bottom;
        return { x: from.x, y: r.top + r.height / 2 >= from.y ? r.top : rowBottom };
      }
      return { x: r.left + r.width / 2 >= from.x ? r.left : r.right, y: r.top + 22 };
    },
    canLink: (id) => (id < 0 ? run !== null && phaseRefusal(run.sourceId, -id, tasks) === null : linkTargets?.get(id) === null),
    scroller: () => scrollRef.current,
  };

  return (
    <ChainDrag
      key={run.key}
      sourceId={run.sourceId}
      targeting={phaseTargeting}
      start={run.start}
      onOver={(overId) => setChain((ch) => (ch && ch.overId !== overId ? { ...ch, overId } : ch))}
      onDrop={(targetId) => {
        setChain(null);
        const source = phases.find((p) => p.id === run.sourceId);
        if (targetId < 0) {
          const task = tasks.find((t) => t.id === -targetId);
          if (!source || !task) return Promise.resolve("cancelled" as const);
          return blockerLinks.addPhase(task, source).then((ok) => (ok ? ("applied" as const) : ("cancelled" as const)));
        }
        const target = phases.find((p) => p.id === targetId);
        return source && target ? addDependency(target, source) : Promise.resolve("cancelled");
      }}
      onDone={() => {
        setChain(null);
        onEnd();
      }}
    />
  );
}
