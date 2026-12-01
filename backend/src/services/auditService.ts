import type { AuditEntryDTO } from "@powerscape/shared";
import { isTransaction, json, type DB } from "../db/postgres.js";
import { announceChange, projectAudience, projectAudiences, type ChangeAudience, type ChangeKind } from "./changeStream.js";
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
  // Recorded for the activity log only; never undoable, so written in batches of their own
  // or alongside other non-undoable rows.
  | "project_tags_updated"
  | "member_added"
  | "member_updated"
  | "member_removed"
  | "attachment_added"
  | "email_changed"
  | "workspace_created"
  | "workspace_renamed"
  | "workspace_deleted"
  | "workspace_member_added"
  | "workspace_member_role_changed"
  | "workspace_member_removed"
  | "global_admin_transferred"
  | "user_deleted";

export interface AuditRow {
  id: number;
  user_id: number | null;
  batch_id: string;
  action: AuditAction;
  entity_type: string;
  entity_id: number;
  /** Snapshots (jsonb): the full row before and after, or null for a create / delete. */
  old_values: any;
  new_values: any;
  created_at: string;
  /** The undo batch that reverted this row's batch, while it stays undone. */
  undone_by_batch?: string | null;
  /** Set on rows written by an undo or redo: the batch it reverted. Never shown in activity logs. */
  undoes_batch?: string | null;
  /** The personal API key the change was made through (an MCP call); null in the app. */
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

/** The project an audit snapshot belongs to, when it names one. */
function snapshotProjectId(values: unknown): number | null {
  if (values === null || typeof values !== "object") return null;
  const v = values as Record<string, unknown>;
  for (const key of ["project_id", "projectId", "sourceProjectId"]) {
    if (typeof v[key] === "number") return v[key] as number;
  }
  return null;
}

/** The projects an audited change touches (whose workspaces or boards hear about it). */
function auditProjectIds(entityType: string, entityId: number, oldValues: unknown, newValues: unknown): Set<number> {
  const projectIds = new Set<number>();
  if (entityType === "project") projectIds.add(entityId);
  for (const values of [oldValues, newValues]) {
    const id = snapshotProjectId(values);
    if (id !== null) projectIds.add(id);
  }
  return projectIds;
}

/** Who hears about an audited change: the workspaces or boards of the projects it touches. */
async function auditAudiences(
  db: DB,
  entityType: string,
  entityId: number,
  oldValues: unknown,
  newValues: unknown,
  /** Project id -> audience already looked up in this call (writeAudits). */
  cache?: Map<number, ChangeAudience>,
): Promise<ChangeAudience[]> {
  if (entityType === "workspace") return [{ workspaceId: entityId }];
  const projectIds = auditProjectIds(entityType, entityId, oldValues, newValues);
  if (projectIds.size === 0) return [null];
  const seen = new Map<string, ChangeAudience>();
  for (const id of projectIds) {
    let audience = cache?.get(id);
    if (audience === undefined) {
      audience = await projectAudience(db, id);
      cache?.set(id, audience);
    }
    seen.set(JSON.stringify(audience), audience);
  }
  return [...seen.values()];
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
  // Every audited change announces itself to the people who can see it: the delivered event
  // tells them (but the actor) to refetch. A rolled-back transaction's announcement never goes out.
  for (const audience of await auditAudiences(db, entityType, entityId, oldValues, newValues)) {
    await announceChange(db, entityType as ChangeKind, userId, audience);
  }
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

export interface AuditEntry {
  action: AuditAction;
  entityType: string;
  entityId: number;
  oldValues: unknown;
  newValues: unknown;
}

/** Rows per INSERT: 8 parameters each, well under Postgres's 65535. */
const AUDIT_INSERT_CHUNK = 2000;

/**
 * Records several changes of one batch, with the same result as calling writeAudit for each in
 * order, in a handful of statements instead of four or five per row (a move that carries hundreds
 * of phases and reminders writes them all at once): the audiences are looked up once per project,
 * each distinct announcement is sent once (inside a transaction Postgres delivers identical ones
 * once anyway), earlier rows of the batch to coalesce with are found in one query, and the new
 * rows go in with multi-row INSERTs, in the order given.
 */
export async function writeAudits(db: DB, userId: number, batchId: string, entries: readonly AuditEntry[]): Promise<void> {
  if (entries.length === 0) return;
  // An entity listed twice coalesces with itself; leave that rare case to the row-by-row path.
  if (new Set(entries.map((e) => `${e.entityType}:${e.entityId}`)).size < entries.length) {
    for (const e of entries) await writeAudit(db, userId, batchId, e.action, e.entityType, e.entityId, e.oldValues, e.newValues);
    return;
  }

  // Every project's audience in one query.
  const audiences = await projectAudiences(
    db,
    entries.filter((e) => e.entityType !== "workspace").flatMap((e) => [...auditProjectIds(e.entityType, e.entityId, e.oldValues, e.newValues)]),
  );
  const announced = new Set<string>();
  const dedupe = isTransaction(db);
  for (const e of entries) {
    for (const audience of await auditAudiences(db, e.entityType, e.entityId, e.oldValues, e.newValues, audiences)) {
      const key = JSON.stringify([e.entityType, audience]);
      if (dedupe && announced.has(key)) continue;
      announced.add(key);
      await announceChange(db, e.entityType as ChangeKind, userId, audience);
    }
  }

  // Earlier rows of this batch for the coalesced entity types, found in one query.
  const coalesced = entries.filter((e) => COALESCED[e.entityType]);
  const previous = new Map<string, Pick<AuditRow, "id" | "action">>();
  if (coalesced.length > 0) {
    const rows = await db<Pick<AuditRow, "id" | "action" | "entity_type" | "entity_id">[]>`
      SELECT id, action, entity_type, entity_id FROM audit_log
      WHERE batch_id = ${batchId}
        AND entity_type = ANY(${[...new Set(coalesced.map((e) => e.entityType))]}::text[])
        AND entity_id = ANY(${[...new Set(coalesced.map((e) => e.entityId))]}::int[])`;
    for (const r of rows) previous.set(`${r.entity_type}:${r.entity_id}`, r);
  }

  const inserts: AuditEntry[] = [];
  for (const e of entries) {
    const prev = COALESCED[e.entityType] ? previous.get(`${e.entityType}:${e.entityId}`) : undefined;
    if (!prev) {
      inserts.push(e);
      continue;
    }
    const actions = COALESCED[e.entityType]!;
    const first = kindOf(prev.action);
    const last = kindOf(e.action);
    if (first === "create" && last === "delete") {
      await db`DELETE FROM audit_log WHERE id = ${prev.id}`;
      continue;
    }
    const merged: Kind = first === "create" ? "create" : last === "delete" ? "delete" : "update";
    await db`UPDATE audit_log SET action = ${actions[merged]}, new_values = ${json(db, e.newValues)} WHERE id = ${prev.id}`;
  }

  const apiKeyId = currentApiKeyId();
  for (let i = 0; i < inserts.length; i += AUDIT_INSERT_CHUNK) {
    const rows = inserts.slice(i, i + AUDIT_INSERT_CHUNK).map((e) => ({
      user_id: userId,
      batch_id: batchId,
      action: e.action,
      entity_type: e.entityType,
      entity_id: e.entityId,
      old_values: json(db, e.oldValues),
      new_values: json(db, e.newValues),
      api_key_id: apiKeyId,
    }));
    await db`INSERT INTO audit_log ${db(rows)}`;
  }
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
