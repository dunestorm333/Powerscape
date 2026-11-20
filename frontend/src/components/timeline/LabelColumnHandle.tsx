import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { LABEL_DEFAULT_W, LABEL_KEY_STEP, LABEL_MAX_W, LABEL_MIN_W } from "../../lib/roadmapLabel";

/**
 * The draggable right edge of the roadmap's project column. Dragging resizes the column (clamped by
 * the caller), arrow keys step it, Home and End jump to the narrowest and widest, Enter collapses or
 * opens it, and a double-click puts it back to the default width. `focusable` is false on the
 * second copy of the edge (the column is split into a header and a body cell), so the edge is one
 * tab stop.
 */
export function LabelColumnHandle({
  width,
  collapsed,
  onResize,
  onToggle,
  onDragging,
  focusable = true,
}: {
  width: number;
  collapsed: boolean;
  onResize: (width: number) => void;
  onToggle: () => void;
  onDragging: (dragging: boolean) => void;
  focusable?: boolean;
}) {
  const start = useRef<{ x: number; width: number } | null>(null);

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // A collapsed column opens from its minimum, so the drag grows it from there.
    start.current = { x: e.clientX, width: collapsed ? LABEL_MIN_W : width };
    onDragging(true);
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!start.current) return;
    onResize(start.current.width + e.clientX - start.current.x);
  }
  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    if (!start.current) return;
    start.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    onDragging(false);
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const next =
      e.key === "ArrowLeft" ? width - LABEL_KEY_STEP
      : e.key === "ArrowRight" ? width + LABEL_KEY_STEP
      : e.key === "Home" ? LABEL_MIN_W
      : e.key === "End" ? LABEL_MAX_W
      : null;
    if (e.key === "Enter") {
      e.preventDefault();
      onToggle();
    } else if (next !== null) {
      e.preventDefault();
      onResize(next);
    }
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize project column"
      aria-valuemin={LABEL_MIN_W}
      aria-valuemax={LABEL_MAX_W}
      aria-valuenow={collapsed ? LABEL_MIN_W : width}
      aria-hidden={focusable ? undefined : true}
      tabIndex={focusable ? 0 : -1}
      title="Drag to resize, double-click to reset"
      data-label-resize
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => onResize(LABEL_DEFAULT_W)}
      onKeyDown={onKeyDown}
      className="group absolute inset-y-0 -right-1.5 z-40 flex w-3 cursor-col-resize touch-none justify-center outline-none"
    >
      <span
        aria-hidden
        className="h-full w-0.5 bg-transparent transition-colors duration-150 group-hover:bg-indigo-400/70 group-focus-visible:bg-indigo-400 group-active:bg-indigo-400"
      />
    </div>
  );
}
