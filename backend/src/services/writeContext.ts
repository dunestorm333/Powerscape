import type { DB } from "../db/sqlite.js";

const ROLLBACK = Symbol("dry run");
const dryRunDepth = new WeakMap<DB, number>();

/**
 * Runs a write and rolls it back, returning what it would have returned. Previews use the very
 * code path that applies the change, so a preview always equals the apply that follows it.
 * While it runs, `inDryRun(db)` is true, so side effects that belong only to committed actions
 * (notifications) can skip themselves rather than rely on the rollback alone.
 */
export function dryRun<T>(db: DB, fn: () => T): T {
  let result: { value: T } | undefined;
  dryRunDepth.set(db, (dryRunDepth.get(db) ?? 0) + 1);
  try {
    db.transaction(() => {
      result = { value: fn() };
      throw ROLLBACK;
    })();
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  } finally {
    dryRunDepth.set(db, dryRunDepth.get(db)! - 1);
  }
  return result!.value;
}

/** True while a `dryRun` preview is executing on this connection. */
export function inDryRun(db: DB): boolean {
  return (dryRunDepth.get(db) ?? 0) > 0;
}
