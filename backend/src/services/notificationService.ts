import type { NotificationDTO, NotificationListDTO, NotificationSettings, NotificationType, ProjectChangeDTO } from "@powerscape/shared";
import { inDryRun, json, nowISO, single, type DB } from "../db/postgres.js";
import { notFound } from "../errors.js";
import type { UserRow } from "./authService.js";
import type { ProjectRow } from "./projectService.js";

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
  payload: Record<string, unknown>;
  read_at: string | null;
  created_at: string;
}

/** The Postgres channel that announces new notifications (payload: a JSON array of user ids). */
export const NOTIFICATION_CHANNEL = "powerscape_notifications";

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
  /** A boolean notification setting; recipients who switched it off are skipped. */
  setting?: { [K in keyof NotificationSettings]: NotificationSettings[K] extends boolean ? K : never }[keyof NotificationSettings];
}

function toDTO(row: NotificationRow): NotificationDTO {
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    entityType: row.entity_type,
    entityId: row.entity_id,
    payload: row.payload,
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

/**
 * Writes one notification per distinct, active recipient. Does nothing inside a dry run, so
 * previews never notify even before their rollback. Returns the number of rows written.
 */
export async function notify(db: DB, recipients: Iterable<number>, n: NewNotification, options: NotifyOptions = {}): Promise<number> {
  if (inDryRun()) return 0;
  const ids = [...new Set(recipients)].filter((id) => id !== options.exceptUserId);
  if (ids.length === 0) return 0;
  const createdAt = options.createdAt ?? nowISO();
  const setting = options.setting ?? null;
  // One row per active recipient, in the order given.
  const written = await db<{ user_id: number }[]>`
    INSERT INTO notifications (user_id, type, entity_type, entity_id, payload, created_at)
    SELECT r.id, ${n.type}::text, ${n.entityType}::text, ${n.entityId}::int, ${json(db, n.payload)}::jsonb, ${createdAt}::timestamptz
    FROM unnest(${ids}::int[]) WITH ORDINALITY AS r(id, ord)
    JOIN users u ON u.id = r.id AND u.is_active
      AND (${setting}::text IS NULL OR COALESCE((u.notification_settings ->> ${setting}::text)::boolean, true))
    ORDER BY r.ord
    RETURNING user_id`;
  // Delivered to listeners (the live stream) when the surrounding transaction commits.
  if (written.length > 0) await db`SELECT pg_notify(${NOTIFICATION_CHANNEL}::text, ${JSON.stringify(written.map((r) => r.user_id))}::text)`;
  return written.count;
}

// ---- Reading and marking (a user only ever sees their own) ----

export interface NotificationQuery {
  unreadOnly: boolean;
  limit: number;
  /** Only notifications with an id below this (the previous page's `nextBefore`). */
  before?: number;
}

export async function listNotifications(db: DB, user: UserRow, query: NotificationQuery): Promise<NotificationListDTO> {
  const before = query.before ?? null;
  const rows = await db<NotificationRow[]>`
    SELECT * FROM notifications
    WHERE user_id = ${user.id} AND (NOT ${query.unreadOnly}::boolean OR read_at IS NULL)
      AND (${before}::int IS NULL OR id < ${before}::int)
    ORDER BY id DESC LIMIT ${query.limit + 1}`;
  const page = rows.slice(0, query.limit);
  const { unreadCount } = await single(db<{ unreadCount: number }[]>`
    SELECT COUNT(*) AS "unreadCount" FROM notifications WHERE user_id = ${user.id} AND read_at IS NULL`);
  return {
    notifications: page.map(toDTO),
    unreadCount,
    nextBefore: rows.length > query.limit ? page[page.length - 1]!.id : null,
  };
}

/** Marks one of the user's notifications read (or unread). Someone else's is reported as not found. */
export async function markNotification(db: DB, user: UserRow, id: number, read: boolean): Promise<NotificationDTO> {
  const [row] = await db<NotificationRow[]>`SELECT * FROM notifications WHERE id = ${id} AND user_id = ${user.id}`;
  if (!row) throw notFound("Notification not found");
  const readAt = read ? (row.read_at ?? nowISO()) : null;
  if (readAt !== row.read_at) await db`UPDATE notifications SET read_at = ${readAt} WHERE id = ${id}`;
  return toDTO({ ...row, read_at: readAt });
}

export async function markAllNotificationsRead(db: DB, user: UserRow): Promise<{ updated: number }> {
  const result = await db`UPDATE notifications SET read_at = ${nowISO()} WHERE user_id = ${user.id} AND read_at IS NULL`;
  return { updated: result.count };
}

// ---- Project milestones (spec §2.5): to the project's subscribers ----

export async function projectSubscriberIds(db: DB, projectId: number): Promise<number[]> {
  return (await db<{ user_id: number }[]>`SELECT user_id FROM subscribers WHERE project_id = ${projectId} ORDER BY user_id`).map(
    (r) => r.user_id,
  );
}

function projectPayload(project: Pick<ProjectRow, "id" | "name">) {
  return { projectId: project.id, projectName: project.name };
}

/**
 * Project started (planning -> active) and completed (-> completed). Resuming from on hold and
 * reopening a completed project are not "started"; pause/resume notifications are Phase 4's.
 */
export async function notifyProjectStatusChange(db: DB, actorId: number, before: ProjectRow, after: ProjectRow): Promise<void> {
  let type: NotificationType | null = null;
  if (before.status === "planning" && after.status === "active") type = "project_started";
  else if (before.status !== "completed" && after.status === "completed") type = "project_completed";
  if (!type) return;
  await notify(
    db,
    await projectSubscriberIds(db, after.id),
    { type, entityType: "project", entityId: after.id, payload: projectPayload(after) },
    { exceptUserId: actorId },
  );
}

/**
 * Projects pushed later by auto-shift (spec §2.5 "delayed by auto-shift"). `changes` are the
 * applied date changes; `movedByUser` is the project the user moved directly, which is not
 * "delayed by auto-shift" itself.
 */
export async function notifyProjectsDelayed(
  db: DB,
  actorId: number,
  changes: readonly ProjectChangeDTO[],
  cause: Pick<ProjectRow, "id" | "name">,
  movedByUser: number | null,
): Promise<void> {
  for (const c of changes) {
    if (c.projectId === movedByUser) continue;
    if (c.newStart <= c.oldStart && c.newEnd <= c.oldEnd) continue;
    const [project] = await db<{ name: string }[]>`SELECT name FROM projects WHERE id = ${c.projectId}`;
    await notify(
      db,
      await projectSubscriberIds(db, c.projectId),
      {
        type: "project_delayed",
        entityType: "project",
        entityId: c.projectId,
        payload: {
          ...projectPayload({ id: c.projectId, name: project!.name }),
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
