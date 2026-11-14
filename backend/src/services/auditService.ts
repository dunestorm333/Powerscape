import type { AuditEntryDTO } from "@powerscape/shared";
import { json, type DB } from "../db/postgres.js";
import { announceChange, type ChangeKind } from "./changeStream.js";
import { currentApiKeyId } from "./requestContext.js";

export type AuditAction =
  | "project_created"
  | "project_updated"
  | "project_moved"
  | "project_start_extended"
  | "dependency_added"
  | "dependency_removed"
  | "phase_created"
  | "phase_updated"
  | "phase_deleted"
  | "task_created"
  | "task_updated"
  | "task_deleted"
  | "phase_dependency_added"
  | "phase_dependency_removed"
  | "subscriber_added"
  | "subscriber_updated"
  | "subscriber_removed"
  | "task_subscriber_added"
  | "task_subscriber_updated"
  | "task_subscriber_removed"
  | "task_tags_updated"
  // Recorded for the activity log only (Phase 6.15); never undoable, so written in batches of their own
  // or alongside other non-undoable rows.
  | "member_added"
  | "member_updated"
  | "member_removed"
  | "attachment_added";

export interface AuditRow {
  id: number;
  user_id: number;
  batch_id: string;
  action: AuditAction;
  entity_type: string;
  entity_id: number;
  /** Snapshots (jsonb): the full row before and after, or null for a create / delete. */
  old_values: any;
  new_values: any;
  created_at: string;
  /** The undo batch that reverted this row's batch, while it stays undone (Phase 6.15). */
  undone_by_batch?: string | null;
  /** Set on rows written by an undo or redo: the batch it reverted. Never shown in activity logs. */
  undoes_batch?: string | null;
  /** The personal API key the change was made through (an MCP call, Phase 6.16); null in the app. */
  api_key_id?: number | null;
}

type Kind = "create" | "update" | "delete";

/** Entity types whose rows are coalesced to one audit row per entity per batch. */
const COALESCED: Record<string, Record<Kind, AuditAction>> = {
  phase: { create: "phase_created", update: "phase_updated", delete: "phase_deleted" },
  task: { create: "task_created", update: "task_updated", delete: "task_deleted" },
  phase_dependency: { create: "phase_dependency_added", update: "phase_dependency_added", delete: "phase_dependency_removed" },
};

function kindOf(action: AuditAction): Kind {
  if (action.endsWith("_created") || action.endsWith("_added")) return "create";
  if (action.endsWith("_deleted") || action.endsWith("_removed")) return "delete";
  return "update";
}

/**
 * Records one change in a batch. Phase, task and phase-dependency changes are coalesced: when
 * one action touches the same row twice (e.g. a phase shifted and then unblocked), the batch
 * keeps a single row from the first old value to the last new value, so undo reverts it in one
 * step and its "unchanged since" check compares against the final state.
 */
export async function writeAudit(
  db: DB,
  userId: number,
  batchId: string,
  action: AuditAction,
  entityType: string,
  entityId: number,
  oldValues: unknown,
  newValues: unknown,
): Promise<void> {
  // Every audited change announces itself (Phase 6.20): the delivered event tells every viewer
  // but the actor to refetch. A rolled-back transaction's announcement never goes out.
  await announceChange(db, entityType as ChangeKind, userId);
  const actions = COALESCED[entityType];
  if (actions) {
    const [prev] = await db<Pick<AuditRow, "id" | "action">[]>`
      SELECT id, action FROM audit_log WHERE batch_id = ${batchId} AND entity_type = ${entityType} AND entity_id = ${entityId}`;
    if (prev) {
      const first = kindOf(prev.action);
      const last = kindOf(action);
      if (first === "create" && last === "delete") {
        await db`DELETE FROM audit_log WHERE id = ${prev.id}`;
        return;
      }
      const merged: Kind = first === "create" ? "create" : last === "delete" ? "delete" : "update";
      await db`UPDATE audit_log SET action = ${actions[merged]}, new_values = ${json(db, newValues)} WHERE id = ${prev.id}`;
      return;
    }
  }
  await db`
    INSERT INTO audit_log (user_id, batch_id, action, entity_type, entity_id, old_values, new_values, api_key_id)
    VALUES (${userId}, ${batchId}, ${action}, ${entityType}, ${entityId}, ${json(db, oldValues)}, ${json(db, newValues)},
            ${currentApiKeyId()})`;
}

/**
 * Records that `undoBatchId` reverted `batchId`, for the activity logs: the undo's own rows are
 * marked (so they are never shown as entries), and the original action of the undo/redo chain is
 * marked undone, or live again when this is a redo (an undo of an undo).
 */
export async function markUndo(db: DB, batchId: string, undoBatchId: string): Promise<void> {
  await db`UPDATE audit_log SET undoes_batch = ${batchId} WHERE batch_id = ${undoBatchId}`;
  // Walk back to the action that started the chain; each step back is one more undo.
  let origin = batchId;
  let depth = 1;
  for (;;) {
    const [row] = await db<{ undoes_batch: string | null }[]>`
      SELECT undoes_batch FROM audit_log WHERE batch_id = ${origin} AND undoes_batch IS NOT NULL LIMIT 1`;
    if (!row?.undoes_batch) break;
    origin = row.undoes_batch;
    depth++;
  }
  const undoneBy = depth % 2 === 1 ? undoBatchId : null;
  await db`UPDATE audit_log SET undone_by_batch = ${undoneBy} WHERE batch_id = ${origin}`;
}

export function toAuditDTO(row: AuditRow): AuditEntryDTO {
  return {
    id: row.id,
    userId: row.user_id,
    batchId: row.batch_id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    oldValues: row.old_values,
    newValues: row.new_values,
    createdAt: row.created_at,
  };
}

export async function listAudit(db: DB, entityType: string, entityId: number): Promise<AuditEntryDTO[]> {
  const rows = await db<AuditRow[]>`
    SELECT * FROM audit_log WHERE entity_type = ${entityType} AND entity_id = ${entityId} ORDER BY id DESC LIMIT 200`;
  return rows.map(toAuditDTO);
}
