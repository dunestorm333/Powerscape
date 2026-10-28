import type { DB } from "../db/sqlite.js";

/**
 * Hook: called when phases become unblocked (their last incomplete predecessor completed, or
 * the dependency holding them was removed). Spec §2.4: "When a phase becomes unblocked, the
 * owners of its tasks are notified that they can start" — the notification itself is Task 5's.
 *
 * It runs inside the write transaction that unblocked the phases, after their `unblocked_at`
 * and their To-do tasks' SLA clocks have been set. Database writes made here commit or roll
 * back with that change; previews are rolled-back dry runs, so anything written here during a
 * preview disappears too. Don't perform external side effects (email, push) from here directly.
 *
 * It is not called when undo/redo merely restores an earlier unblocked state.
 */
export function phasesUnblocked(_db: DB, _projectId: number, _phaseIds: readonly number[], _batchId: string): void {
  // Intentionally empty until notifications land (Task 5).
}
