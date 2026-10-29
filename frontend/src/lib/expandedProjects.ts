/*
 * Which roadmap projects a viewer has expanded, kept in this browser per user (a per-viewer
 * convenience like the theme cache). Storage can be missing or throw (private mode, blocked
 * site data): reads then return nothing and writes are dropped.
 */

export const EXPANDED_KEY = "powerscape-timeline-expanded";

export type Store = Pick<Storage, "getItem" | "setItem">;

function readAll(storage: Store | undefined): Record<string, number[]> {
  try {
    const raw = storage?.getItem(EXPANDED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, number[]>) : {};
  } catch {
    return {};
  }
}

export function readExpanded(storage: Store | undefined, userId: number): number[] {
  const ids = readAll(storage)[String(userId)];
  return Array.isArray(ids) ? ids.filter((id) => Number.isInteger(id) && id > 0) : [];
}

export function writeExpanded(storage: Store | undefined, userId: number, ids: Iterable<number>): void {
  try {
    const all = readAll(storage);
    all[String(userId)] = [...ids].sort((a, b) => a - b);
    storage?.setItem(EXPANDED_KEY, JSON.stringify(all));
  } catch {
    // Not fatal: the rows just start collapsed next time.
  }
}

/** localStorage, or undefined where accessing it throws. */
export function browserStorage(): Store | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}
