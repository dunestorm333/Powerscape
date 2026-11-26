/** Where the `n` shortcut's new task goes: a board column (a phase id, or "backlog") and whether it goes first. */
export interface NewTaskRequest {
  target: string;
  atStart: boolean;
}

/** The last pointer position inside the window, or null once the pointer has left it. */
let cursor: { x: number; y: number } | null = null;

/** Follows the pointer so `n` knows where it is. Returns a function that stops following. */
export function trackCursor(doc: Document = document): () => void {
  const move = (e: PointerEvent) => {
    cursor = { x: e.clientX, y: e.clientY };
  };
  // A move out of the window with no element entered means the pointer is off screen.
  const out = (e: MouseEvent) => {
    if (e.relatedTarget === null) cursor = null;
  };
  doc.addEventListener("pointermove", move);
  doc.addEventListener("mouseout", out);
  return () => {
    doc.removeEventListener("pointermove", move);
    doc.removeEventListener("mouseout", out);
  };
}

/**
 * The new task's place for `n`: the column under the pointer, at its end. With the pointer off
 * screen (or over no column), the first column's first position. Null when the page has no board.
 */
export function newTaskRequestAtCursor(doc: Document = document, win: Window = window): NewTaskRequest | null {
  const onScreen = cursor !== null && cursor.x >= 0 && cursor.y >= 0 && cursor.x < win.innerWidth && cursor.y < win.innerHeight;
  if (onScreen) {
    const column = doc.elementFromPoint?.(cursor!.x, cursor!.y)?.closest<HTMLElement>("[data-phase-col]");
    if (column?.dataset.phaseCol) return { target: column.dataset.phaseCol, atStart: false };
  }
  const first = doc.querySelector<HTMLElement>("[data-phase-col]");
  if (first?.dataset.phaseCol) return { target: first.dataset.phaseCol, atStart: true };
  if (doc.querySelector("[data-add-task]")) return { target: "backlog", atStart: false };
  return null;
}
