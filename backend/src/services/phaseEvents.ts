import type { DB } from "../db/sqlite.js";
import { notify } from "./notificationService.js";

/**
 * Hook: called when phases become unblocked by a forward user action (their last incomplete
 * predecessor completed, or the dependency holding them was removed). Spec §2.4: "When a phase
 * becomes unblocked, the owners of its tasks are notified that they can start."
 *
 * It runs inside the write transaction that unblocked the phases, after their `unblocked_at`
 * has been set, so the notification rows commit or roll back
 * with that change. It is not called for undo/redo or during dry-run previews
 * (phaseSchedule.ts reconcileBlocking). In-app rows only: no external side effects from here.
 */
export function phasesUnblocked(db: DB, projectId: number, phaseIds: readonly number[], batchId: string, actorId: number): void {
  const projectName = db.prepare("SELECT name FROM projects WHERE id = ?").pluck().get(projectId) as string;
  for (const phaseId of phaseIds) {
    const phaseName = db.prepare("SELECT name FROM project_phases WHERE id = ?").pluck().get(phaseId) as string;
    // Owners of the work that can now start; finished tasks have nothing left to start.
    // A linked card with an unfinished shared sub-task of its own still has work to start.
    const owners = db
      .prepare(
        `SELECT owner_id FROM tasks WHERE phase_id = ? AND status <> 'done'
         UNION
         SELECT card.owner_id FROM subtask_card_status c JOIN tasks card ON card.id = c.card_id
         WHERE card.phase_id = ? AND c.status <> 'done'
         ORDER BY 1`,
      )
      .pluck()
      .all(phaseId, phaseId) as number[];
    notify(
      db,
      owners,
      { type: "phase_unblocked", entityType: "phase", entityId: phaseId, payload: { projectId, projectName, phaseId, phaseName, batchId } },
      { exceptUserId: actorId },
    );
  }
}
