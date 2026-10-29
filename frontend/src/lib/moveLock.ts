/*
 * The roadmap's move lock: when on, project bars can't be dragged or nudged with the arrow keys
 * (opening, expanding and zooming still work). Remembered per user in this browser, like the
 * expanded rows; storage can be missing or throw, in which case reads say "unlocked" and writes
 * are dropped.
 */
import type { Store } from "./expandedProjects";

export const LOCK_KEY = "powerscape-timeline-locked";

function readAll(storage: Store | undefined): Record<string, boolean> {
  try {
    const raw = storage?.getItem(LOCK_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export function readMoveLocked(storage: Store | undefined, userId: number): boolean {
  return readAll(storage)[String(userId)] === true;
}

export function writeMoveLocked(storage: Store | undefined, userId: number, locked: boolean): void {
  try {
    const all = readAll(storage);
    all[String(userId)] = locked;
    storage?.setItem(LOCK_KEY, JSON.stringify(all));
  } catch {
    // Not fatal: the roadmap just starts unlocked next time.
  }
}

/** Whether a bar may be moved on the roadmap: the viewer can edit it and the roadmap isn't locked. */
export function canMoveBar(editable: boolean, locked: boolean): boolean {
  return editable && !locked;
}
