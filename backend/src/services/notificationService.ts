import type { NotificationDTO, NotificationListDTO, NotificationType, ProjectChangeDTO } from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { notFound } from "../errors.js";
import type { UserRow } from "./authService.js";
import type { ProjectRow } from "./projectService.js";
import { inDryRun } from "./writeContext.js";

/**
 * In-app notifications (spec §2.5): rows in `notifications`, read by the header bell. Rows are
 * written inside the transaction of the change that caused them, so they commit or roll back
 * with it. There is no outbound I/O (email, push) here.
 */

interface NotificationRow {
  id: number;
  user_id: number;
  type: NotificationType;
  entity_type: string;
  entity_id: number;
  payload: string;
  read_at: string | null;
  created_at: string;
}

export interface NewNotification {
  type: NotificationType;
  entityType: string;
  entityId: number;
  payload: Record<string, unknown>;
}

export interface NotifyOptions {
  /** The user whose action caused this; they already know, so they aren't notified. */
  exceptUserId?: number;
  /** Timestamp to record (the reminder job passes its clock). Defaults to now. */
  createdAt?: string;
}

function toDTO(row: NotificationRow): NotificationDTO {
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    entityType: row.entity_type,
    entityId: row.entity_id,
    payload: JSON.parse(row.payload),
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

/**
 * Writes one notification per distinct, active recipient. Does nothing inside a dry run, so
 * previews never notify even before their rollback. Returns the number of rows written.
 */
export function notify(db: DB, recipients: Iterable<number>, n: NewNotification, options: NotifyOptions = {}): number {
  if (inDryRun(db)) return 0;
  const ids = [...new Set(recipients)].filter((id) => id !== options.exceptUserId);
  if (ids.length === 0) return 0;
  const active = new Set(
    db
      .prepare(`SELECT id FROM users WHERE is_active = 1 AND id IN (${ids.map(() => "?").join(", ")})`)
      .pluck()
      .all(...ids) as number[],
  );
  const insert = db.prepare(
    "INSERT INTO notifications (user_id, type, entity_type, entity_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const createdAt = options.createdAt ?? nowISO();
  const payload = JSON.stringify(n.payload);
  let written = 0;
  for (const id of ids) {
    if (!active.has(id)) continue;
    insert.run(id, n.type, n.entityType, n.entityId, payload, createdAt);
    written++;
  }
  return written;
}

// ---- Reading and marking (a user only ever sees their own) ----

export interface NotificationQuery {
  unreadOnly: boolean;
  limit: number;
  /** Only notifications with an id below this (the previous page's `nextBefore`). */
  before?: number;
}

export function listNotifications(db: DB, user: UserRow, query: NotificationQuery): NotificationListDTO {
  const rows = db
    .prepare(
      `SELECT * FROM notifications
       WHERE user_id = @user AND (@unread = 0 OR read_at IS NULL) AND (@before IS NULL OR id < @before)
       ORDER BY id DESC LIMIT @limit`,
    )
    .all({ user: user.id, unread: query.unreadOnly ? 1 : 0, before: query.before ?? null, limit: query.limit + 1 }) as NotificationRow[];
  const page = rows.slice(0, query.limit);
  const unreadCount = db
    .prepare("SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL")
    .pluck()
    .get(user.id) as number;
  return {
    notifications: page.map(toDTO),
    unreadCount,
    nextBefore: rows.length > query.limit ? page[page.length - 1]!.id : null,
  };
}

/** Marks one of the user's notifications read (or unread). Someone else's is reported as not found. */
export function markNotification(db: DB, user: UserRow, id: number, read: boolean): NotificationDTO {
  const row = db.prepare("SELECT * FROM notifications WHERE id = ? AND user_id = ?").get(id, user.id) as
    | NotificationRow
    | undefined;
  if (!row) throw notFound("Notification not found");
  const readAt = read ? (row.read_at ?? nowISO()) : null;
  if (readAt !== row.read_at) db.prepare("UPDATE notifications SET read_at = ? WHERE id = ?").run(readAt, id);
  return toDTO({ ...row, read_at: readAt });
}

export function markAllNotificationsRead(db: DB, user: UserRow): { updated: number } {
  const { changes } = db
    .prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL")
    .run(nowISO(), user.id);
  return { updated: changes };
}

// ---- Project milestones (spec §2.5): to the project's subscribers ----

export function projectSubscriberIds(db: DB, projectId: number): number[] {
  return db.prepare("SELECT user_id FROM subscribers WHERE project_id = ? ORDER BY user_id").pluck().all(projectId) as number[];
}

function projectPayload(project: Pick<ProjectRow, "id" | "name">) {
  return { projectId: project.id, projectName: project.name };
}

/**
 * Project started (planning -> active) and completed (-> completed). Resuming from on hold and
 * reopening a completed project are not "started"; pause/resume notifications are Phase 4's.
 */
export function notifyProjectStatusChange(db: DB, actorId: number, before: ProjectRow, after: ProjectRow): void {
  let type: NotificationType | null = null;
  if (before.status === "planning" && after.status === "active") type = "project_started";
  else if (before.status !== "completed" && after.status === "completed") type = "project_completed";
  if (!type) return;
  notify(
    db,
    projectSubscriberIds(db, after.id),
    { type, entityType: "project", entityId: after.id, payload: projectPayload(after) },
    { exceptUserId: actorId },
  );
}

/**
 * Projects pushed later by auto-shift (spec §2.5 "delayed by auto-shift"). `changes` are the
 * applied date changes; `movedByUser` is the project the user moved directly, which is not
 * "delayed by auto-shift" itself.
 */
export function notifyProjectsDelayed(
  db: DB,
  actorId: number,
  changes: readonly ProjectChangeDTO[],
  cause: Pick<ProjectRow, "id" | "name">,
  movedByUser: number | null,
): void {
  for (const c of changes) {
    if (c.projectId === movedByUser) continue;
    if (c.newStart <= c.oldStart && c.newEnd <= c.oldEnd) continue;
    const name = db.prepare("SELECT name FROM projects WHERE id = ?").pluck().get(c.projectId) as string;
    notify(
      db,
      projectSubscriberIds(db, c.projectId),
      {
        type: "project_delayed",
        entityType: "project",
        entityId: c.projectId,
        payload: {
          ...projectPayload({ id: c.projectId, name }),
          oldStart: c.oldStart,
          oldEnd: c.oldEnd,
          newStart: c.newStart,
          newEnd: c.newEnd,
          causeProjectId: cause.id,
          causeProjectName: cause.name,
        },
      },
      { exceptUserId: actorId },
    );
  }
}
