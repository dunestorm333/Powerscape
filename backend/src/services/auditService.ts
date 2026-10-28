import type { AuditEntryDTO } from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";

export type AuditAction =
  | "project_created"
  | "project_updated"
  | "project_moved"
  | "dependency_added"
  | "dependency_removed"
  | "phase_created"
  | "phase_updated"
  | "phase_deleted"
  | "task_created"
  | "task_updated"
  | "task_deleted";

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
