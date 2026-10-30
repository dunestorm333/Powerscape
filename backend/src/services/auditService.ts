import type { AuditEntryDTO } from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";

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
  | "task_link_group_created"
  | "task_link_group_updated"
  | "task_link_group_deleted"
  | "task_card_status_created"
  | "task_card_status_updated"
  | "task_card_status_deleted";

export interface AuditRow {
  id: number;
  user_id: number;
  batch_id: string;
  action: AuditAction;
  entity_type: string;
  entity_id: number;
  old_values: string | null;
  new_values: string | null;
  created_at: string;
}

type Kind = "create" | "update" | "delete";

/** Entity types whose rows are coalesced to one audit row per entity per batch. */
const COALESCED: Record<string, Record<Kind, AuditAction>> = {
  phase: { create: "phase_created", update: "phase_updated", delete: "phase_deleted" },
  task: { create: "task_created", update: "task_updated", delete: "task_deleted" },
  task_link_group: { create: "task_link_group_created", update: "task_link_group_updated", delete: "task_link_group_deleted" },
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
export function writeAudit(
  db: DB,
  userId: number,
  batchId: string,
  action: AuditAction,
  entityType: string,
  entityId: number,
  oldValues: unknown,
  newValues: unknown,
): void {
  const actions = COALESCED[entityType];
  if (actions) {
    const prev = db
      .prepare("SELECT id, action FROM audit_log WHERE batch_id = ? AND entity_type = ? AND entity_id = ?")
      .get(batchId, entityType, entityId) as Pick<AuditRow, "id" | "action"> | undefined;
    if (prev) {
      const first = kindOf(prev.action);
      const last = kindOf(action);
      if (first === "create" && last === "delete") {
        db.prepare("DELETE FROM audit_log WHERE id = ?").run(prev.id);
        return;
      }
      const merged: Kind = first === "create" ? "create" : last === "delete" ? "delete" : "update";
      db.prepare("UPDATE audit_log SET action = ?, new_values = ? WHERE id = ?").run(
        actions[merged],
        newValues === null ? null : JSON.stringify(newValues),
        prev.id,
      );
      return;
    }
  }
  db.prepare(
    `INSERT INTO audit_log (user_id, batch_id, action, entity_type, entity_id, old_values, new_values)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    userId,
    batchId,
    action,
    entityType,
    entityId,
    oldValues === null ? null : JSON.stringify(oldValues),
    newValues === null ? null : JSON.stringify(newValues),
  );
}

export function toAuditDTO(row: AuditRow): AuditEntryDTO {
  return {
    id: row.id,
    userId: row.user_id,
    batchId: row.batch_id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    oldValues: row.old_values === null ? null : JSON.parse(row.old_values),
    newValues: row.new_values === null ? null : JSON.parse(row.new_values),
    createdAt: row.created_at,
  };
}

export function listAudit(db: DB, entityType: string, entityId: number): AuditEntryDTO[] {
  return (
    db
      .prepare("SELECT * FROM audit_log WHERE entity_type = ? AND entity_id = ? ORDER BY id DESC LIMIT 200")
      .all(entityType, entityId) as AuditRow[]
  ).map(toAuditDTO);
}
