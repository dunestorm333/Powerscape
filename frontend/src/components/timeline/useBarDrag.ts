import { moveRange, type ProjectListItemDTO } from "@powerscape/shared";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { useMoveProject } from "../../hooks/useMoveProject";
import { edgeRange, type BarEdge } from "../../lib/edgeMove";
import { canMoveBar } from "../../lib/moveLock";
import { canReschedule, refusesMove } from "../../lib/reschedule";
import type { Scale } from "../../lib/timelineScale";
import type { useWorkingCalendar } from "../../queries/useWorkspaceSettings";
import type { BarHandlers } from "./ProjectRow";
import type { DragState } from "./useSchedulePreview";

/**
 * Moving project bars: dragging a bar (or one of its edges) while the roadmap is unlocked, the
 * arrow keys on a focused bar, and the warning when a bar the user may not reschedule is pulled.
 * Also which bar is hovered or focused. Handlers are created once per project and read the latest
 * state through a ref, so memoised rows don't re-render on every hover or pointer move.
 */
export function useBarDrag({
  byId,
  scale,
  move,
  locked,
  isMobile,
  cal,
  openProject,
}: {
  byId: Map<number, ProjectListItemDTO>;
  scale: Scale;
  move: ReturnType<typeof useMoveProject>;
  locked: boolean;
  isMobile: boolean;
  cal: ReturnType<typeof useWorkingCalendar>;
  openProject: (projectId: number) => void;
}) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hoverId, setHoverId] = useState<number | null>(null);
  const justDragged = useRef(false);
  // A drag started on a bar the user may not reschedule: it never moves, and warns once it travels.
  const refusedDrag = useRef<{ projectId: number; originX: number; warned: boolean } | null>(null);

  const latest = useRef({ drag, scale, move, byId, locked, isMobile, cal });
  latest.current = { drag, scale, move, byId, locked, isMobile, cal };

  const handlerCache = useRef(new Map<number, BarHandlers>());
  const handlersFor = (id: number): BarHandlers => {
    let h = handlerCache.current.get(id);
    if (h) return h;
    const project = () => latest.current.byId.get(id)!;
    h = {
      onPointerDown: (e: PointerEvent<SVGGElement>) => {
        const p = project();
        if (latest.current.isMobile || latest.current.locked || latest.current.move.busy || e.button !== 0) return;
        // From here the bar takes the drag, so the roadmap doesn't scroll with it.
        if (refusesMove(p)) {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          refusedDrag.current = { projectId: id, originX: e.clientX, warned: false };
          return;
        }
        if (!canMoveBar(canReschedule(p), latest.current.locked)) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ projectId: id, originX: e.clientX, deltaDays: 0, moved: false });
      },
      onEdgePointerDown: (edge: BarEdge, e: PointerEvent<SVGRectElement>) => {
        const p = project();
        if (latest.current.isMobile || latest.current.locked || latest.current.move.busy || e.button !== 0) return;
        if (!canMoveBar(canReschedule(p), latest.current.locked)) return;
        // The edge takes the drag: the bar's own move doesn't start under it.
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ projectId: id, originX: e.clientX, deltaDays: 0, moved: false, edge });
      },
      onPointerMove: (e: PointerEvent<SVGGElement>) => {
        const { drag, scale } = latest.current;
        const refused = refusedDrag.current;
        if (refused?.projectId === id && !refused.warned && Math.abs(e.clientX - refused.originX) > 3) {
          refused.warned = true;
          latest.current.move.refuseMove(id);
        }
        if (drag?.projectId !== id) return;
        const dx = e.clientX - drag.originX;
        const deltaDays = scale.days(dx);
        const moved = drag.moved || Math.abs(dx) > 3;
        if (deltaDays !== drag.deltaDays || moved !== drag.moved) setDrag({ ...drag, deltaDays, moved });
      },
      onPointerUp: () => {
        // A refused drag ends where it began; it opens nothing if it travelled.
        if (refusedDrag.current?.projectId === id) {
          if (refusedDrag.current.warned) justDragged.current = true;
          refusedDrag.current = null;
        }
        const { drag, move } = latest.current;
        if (drag?.projectId !== id) return;
        setDrag(null);
        if (!drag.moved) return;
        justDragged.current = true;
        if (drag.deltaDays !== 0) {
          const p = project();
          const range = drag.edge
            ? edgeRange(p.startDate, p.predictedEndDate, drag.edge, drag.deltaDays, latest.current.cal)
            : moveRange(p.startDate, p.predictedEndDate, drag.deltaDays, latest.current.cal);
          void move.requestMove(p, range.start, range.end);
        }
      },
      onPointerCancel: () => {
        refusedDrag.current = null;
        setDrag(null);
      },
      onClick: () => {
        if (justDragged.current) {
          justDragged.current = false;
          return;
        }
        openProject(id);
      },
      onKeyDown: (e: KeyboardEvent<SVGGElement>) => {
        const p = project();
        const { move, locked } = latest.current;
        if (e.key === "Enter") openProject(id);
        if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !latest.current.isMobile && !locked && refusesMove(p)) {
          e.preventDefault();
          move.refuseMove(id);
          return;
        }
        if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !latest.current.isMobile && canMoveBar(canReschedule(p), locked) && !move.busy) {
          e.preventDefault();
          const step = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 7 : 1);
          const { start, end } = moveRange(p.startDate, p.predictedEndDate, step, latest.current.cal);
          void move.requestMove(p, start, end);
        }
      },
      onPointerEnter: () => setHoverId(id),
      onPointerLeave: () => setHoverId((h) => (h === id ? null : h)),
      onFocus: () => setHoverId(id),
      onBlur: () => setHoverId((h) => (h === id ? null : h)),
    };
    handlerCache.current.set(id, h);
    return h;
  };

  return { drag, hoverId, handlersFor };
}
