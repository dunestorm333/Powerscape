/*
 * The roadmap's move lock: when on, project bars can't be dragged or nudged with the arrow keys
 * (opening, expanding and zooming still work), and dragging a bar scrolls the roadmap instead.
 */

/** Whether a bar may be moved on the roadmap: the viewer can edit it and the roadmap isn't locked. */
export function canMoveBar(editable: boolean, locked: boolean): boolean {
  return editable && !locked;
}
