import type { DB } from "../db/postgres.js";
import { notify } from "./notificationService.js";

/**
 * Hook: called when phases become unblocked by a forward user action (their last incomplete
 * predecessor completed, or the dependency holding them was removed). Spec §2.4: "When a phase
 * becomes unblocked, the owners of its tasks are notified that they can start."
 *
 * It runs inside the write transaction that unblocked the phases, after their `unblocked_at`
 * has been set, so the notification rows commit or roll back
 * with that change. It is not called for undo/redo or during dry-run previews
 * (phaseSchedule.ts reconcileBlocking). Emails (Phase 6.13) leave only once that transaction commits.
 */
export async function phasesUnblocked(db: DB, projectId: number, phaseIds: readonly number[], batchId: string, actorId: number): Promise<void> {
  const [project] = await db<{ name: string }[]>`SELECT name FROM projects WHERE id = ${projectId}`;
  for (const phaseId of phaseIds) {
    const [phase] = await db<{ name: string }[]>`SELECT name FROM project_phases WHERE id = ${phaseId}`;
    // Owners of the work that can now start; finished tasks have nothing left to start.
    const owners = await db<{ owner_id: number }[]>`
      SELECT DISTINCT owner_id FROM tasks WHERE phase_id = ${phaseId} AND archived_at IS NULL AND status <> 'done' AND owner_id IS NOT NULL ORDER BY 1`;
    await notify(
      db,
      owners.map((o) => o.owner_id),
      {
        type: "phase_unblocked",
        entityType: "phase",
        entityId: phaseId,
        payload: { projectId, projectName: project!.name, phaseId, phaseName: phase!.name, batchId },
      },
      { exceptUserId: actorId },
    );
  }
}
