import {
  NOTIFICATION_SETTINGS_PATH,
  NOTIFICATION_TYPE_ROW,
  notificationEmailKey,
  notificationPath,
  notificationTarget,
  notificationText,
  type NotificationDTO,
  type NotificationEventDTO,
  type NotificationListDTO,
  type NotificationType,
  type ProjectChangeDTO,
} from "@powerscape/shared";
import {
  afterCommit,
  inDryRun,
  json,
  nowISO,
  single,
  type DB,
} from "../db/postgres.js";
import { notFound } from "../errors.js";
import { effectiveSettings, loadTemplate } from "./notificationPreferences.js";
import { getEmailNotifications } from "./workspaceSettingsService.js";
import type { UserRow } from "./authService.js";
import type { MailService } from "./mailService.js";
import type { ProjectRow } from "./projectService.js";

/**
 * Notifications: rows in `notifications`, read by the header bell, and the same
 * notification by email. Rows are written inside the transaction of the change that
 * caused them, so they commit or roll back with it. Emails are sent by this process once that
 * transaction has committed (`afterCommit`), so a rolled-back action mails nothing and, with
 * several replicas, only the instance that raised a notification sends it.
 */

interface NotificationRow {
  id: number;
  user_id: number;
  type: NotificationType;
  entity_type: string;
  entity_id: number;
  payload: Record<string, unknown>;
  workspace_id: number | null;
  workspace_name: string | null;
  read_at: string | null;
  created_at: string;
}

/** The Postgres channel that announces new notifications (payload: a `NotificationAnnouncement`, one per recipient). */
export const NOTIFICATION_CHANNEL = "powerscape_notifications";

/** What is announced on `NOTIFICATION_CHANNEL`: the recipient and the event their open tabs are sent. */
export interface NotificationAnnouncement {
  userId: number;
  event: NotificationEventDTO;
}

export interface NewNotification {
  type: NotificationType;
  entityType: string;
  entityId: number;
  payload: Record<string, unknown>;
  /** The workspace the notification came from; null for My-board and app-wide ones. */
  workspaceId?: number | null;
}

export interface NotifyOptions {
  /** The user whose action caused this; they already know, so they aren't notified. */
  exceptUserId?: number;
  /** Timestamp to record (the reminder job passes its clock). Defaults to now. */
  createdAt?: string;
}

// ---- Email delivery ----

/** How this process emails notifications: set by `buildApp` from its mail service and PUBLIC_URL. */
export interface NotificationMailer {
  mail: MailService;
  /** PUBLIC_URL, without a trailing slash; links in the mail start with it. */
  publicUrl: string;
  /** Where a failed send is reported (it is not retried). */
  onFailure: (details: {
    type: NotificationType;
    userId: number;
    error: string;
  }) => void;
}

let mailer: NotificationMailer | null = null;
const pendingSends = new Set<Promise<void>>();

/** Installs (or with null removes) the mailer; returns a function that removes it again if it is still the one installed. */
export function setNotificationMailer(
  next: NotificationMailer | null,
): () => void {
  mailer = next;
  return () => {
    if (mailer === next) mailer = null;
  };
}

/** Resolves once every notification email started so far has been handed to the transport (tests, shutdown). */
export async function notificationMailSettled(): Promise<void> {
  while (pendingSends.size > 0) await Promise.all([...pendingSends]);
}

interface Recipient {
  id: number;
  email: string;
  notification_settings: unknown;
}

/** One email per recipient, sent after the surrounding transaction commits; failures are logged, never thrown. */
function emailAfterCommit(
  db: DB,
  n: NewNotification,
  recipients: readonly Recipient[],
): void {
  const m = mailer;
  if (!m || recipients.length === 0) return;
  const text = notificationText(n);
  const target = notificationTarget(n);
  const url = target ? `${m.publicUrl}${notificationPath(target)}` : null;
  const settingsUrl = `${m.publicUrl}${NOTIFICATION_SETTINGS_PATH}`;
  afterCommit(db, () => {
    for (const r of recipients) {
      const send = m.mail
        .sendNotification({
          to: r.email,
          title: text.title,
          detail: text.detail,
          url,
          settingsUrl,
        })
        .then(
          (outcome) => {
            if (!outcome.sent && outcome.error)
              m.onFailure({ type: n.type, userId: r.id, error: outcome.error });
          },
          (err: unknown) =>
            m.onFailure({
              type: n.type,
              userId: r.id,
              error: err instanceof Error ? err.message : String(err),
            }),
        )
        .finally(() => pendingSends.delete(send));
      pendingSends.add(send);
    }
  });
}

function toDTO(row: NotificationRow): NotificationDTO {
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    entityType: row.entity_type,
    entityId: row.entity_id,
    payload: row.payload,
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name ?? null,
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

/**
 * Tells each distinct, active recipient, on each channel their effective settings (their
 * overrides over the workspace template) allow for the type's row (`NOTIFICATION_TYPE_ROW`): an
 * in-app row when its In-app switch is on, and an email (after commit) when the workspace has
 * mail, their master "Email notifications" switch is on and the row's Email switch is on. The
 * live-update event for a new in-app row lets the browser show it as a system notification too.
 * The channels are independent. Does nothing inside a dry run, so
 * previews never notify even before their rollback. Returns the number of recipients told on
 * either channel.
 */
export async function notify(
  db: DB,
  recipients: Iterable<number>,
  n: NewNotification,
  options: NotifyOptions = {},
): Promise<number> {
  if (inDryRun()) return 0;
  const ids = [...new Set(recipients)].filter(
    (id) => id !== options.exceptUserId,
  );
  if (ids.length === 0) return 0;
  const createdAt = options.createdAt ?? nowISO();
  const row = NOTIFICATION_TYPE_ROW[n.type];
  // Labelled with the workspace it came from: given, or that of the project the payload names.
  let workspaceId = n.workspaceId;
  if (workspaceId === undefined) {
    const projectId = n.payload.projectId;
    workspaceId = typeof projectId === "number"
      ? ((await db<{ workspace_id: number | null }[]>`SELECT workspace_id FROM projects WHERE id = ${projectId}`)[0]?.workspace_id ?? null)
      : null;
  }
  // The workspace's master switch: off, nothing is emailed to anyone (in-app delivery is unaffected).
  const emailing = (mailer?.mail.enabled ?? false) && (await getEmailNotifications(db));
  const template = await loadTemplate(db);
  const users = new Map(
    (
      await db<Recipient[]>`
        SELECT id, email, notification_settings FROM users WHERE id = ANY(${ids}::int[]) AND is_active`
    ).map((u) => [u.id, u]),
  );
  const inApp: number[] = [];
  const byEmail: Recipient[] = [];
  for (const id of ids) {
    const user = users.get(id);
    if (!user) continue;
    const settings = effectiveSettings(user, template);
    if (row === null || settings[row]) inApp.push(id);
    if (
      emailing &&
      (row === null || settings[notificationEmailKey(row)])
    )
      byEmail.push(user);
  }
  if (inApp.length > 0) {
    // One row per in-app recipient, in the order given.
    const rows = await db<{ id: number; user_id: number }[]>`
      INSERT INTO notifications (user_id, type, entity_type, entity_id, payload, workspace_id, created_at)
      SELECT r.id, ${n.type}::text, ${n.entityType}::text, ${n.entityId}::int, ${json(db, n.payload)}::jsonb,
             ${workspaceId ?? null}::int, ${createdAt}::timestamptz
      FROM unnest(${inApp}::int[]) WITH ORDINALITY AS r(id, ord)
      ORDER BY r.ord
      RETURNING id, user_id`;
    const text = notificationText(n);
    const target = notificationTarget(n);
    // Delivered to listeners (the live stream) when the surrounding transaction commits.
    for (const r of rows) {
      const announcement: NotificationAnnouncement = {
        userId: r.user_id,
        event: {
          id: r.id,
          type: n.type,
          title: text.title,
          text: text.detail,
          link: target ? notificationPath(target) : null,
        },
      };
      await db`SELECT pg_notify(${NOTIFICATION_CHANNEL}::text, ${JSON.stringify(announcement)}::text)`;
    }
  }
  emailAfterCommit(db, n, byEmail);
  return new Set([...inApp, ...byEmail.map((u) => u.id)]).size;
}

// ---- Reading and marking (a user only ever sees their own) ----

export interface NotificationQuery {
  unreadOnly: boolean;
  limit: number;
  /** Only notifications with an id below this (the previous page's `nextBefore`). */
  before?: number;
}

export async function listNotifications(
  db: DB,
  user: UserRow,
  query: NotificationQuery,
): Promise<NotificationListDTO> {
  const before = query.before ?? null;
  const rows = await db<NotificationRow[]>`
    SELECT n.*, w.name AS workspace_name FROM notifications n
    LEFT JOIN workspaces w ON w.id = n.workspace_id
    WHERE n.user_id = ${user.id} AND (NOT ${query.unreadOnly}::boolean OR n.read_at IS NULL)
      AND (${before}::int IS NULL OR n.id < ${before}::int)
    ORDER BY n.id DESC LIMIT ${query.limit + 1}`;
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
export async function markNotification(
  db: DB,
  user: UserRow,
  id: number,
  read: boolean,
): Promise<NotificationDTO> {
  const [row] = await db<
    NotificationRow[]
  >`SELECT n.*, w.name AS workspace_name FROM notifications n
    LEFT JOIN workspaces w ON w.id = n.workspace_id
    WHERE n.id = ${id} AND n.user_id = ${user.id}`;
  if (!row) throw notFound("Notification not found");
  const readAt = read ? (row.read_at ?? nowISO()) : null;
  if (readAt !== row.read_at)
    await db`UPDATE notifications SET read_at = ${readAt} WHERE id = ${id}`;
  return toDTO({ ...row, read_at: readAt });
}

export async function markAllNotificationsRead(
  db: DB,
  user: UserRow,
): Promise<{ updated: number }> {
  const result =
    await db`UPDATE notifications SET read_at = ${nowISO()} WHERE user_id = ${user.id} AND read_at IS NULL`;
  return { updated: result.count };
}

// ---- Project milestones: to the project's subscribers ----

export async function projectSubscriberIds(
  db: DB,
  projectId: number,
): Promise<number[]> {
  return (
    await db<
      { user_id: number }[]
    >`SELECT user_id FROM subscribers WHERE project_id = ${projectId} ORDER BY user_id`
  ).map((r) => r.user_id);
}

function projectPayload(project: Pick<ProjectRow, "id" | "name">) {
  return { projectId: project.id, projectName: project.name };
}

/**
 * Project started (planning -> active) and completed (-> completed). Reopening a completed
 * project is not "started".
 */
export async function notifyProjectStatusChange(
  db: DB,
  actorId: number,
  before: ProjectRow,
  after: ProjectRow,
): Promise<void> {
  let type: NotificationType | null = null;
  if (before.status === "planning" && after.status === "active")
    type = "project_started";
  else if (before.status !== "completed" && after.status === "completed")
    type = "project_completed";
  if (!type) return;
  await notify(
    db,
    await projectSubscriberIds(db, after.id),
    {
      type,
      entityType: "project",
      entityId: after.id,
      payload: projectPayload(after),
    },
    { exceptUserId: actorId },
  );
}

/**
 * Projects pushed later by auto-shift ("delayed by auto-shift"). `changes` are the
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
  const delayed = changes.filter((c) => c.projectId !== movedByUser && !(c.newStart <= c.oldStart && c.newEnd <= c.oldEnd));
  if (delayed.length === 0) return;
  // Names, workspaces and subscribers of every delayed project in two queries, not two per project.
  const ids = [...new Set(delayed.map((c) => c.projectId))];
  const projects = new Map(
    (await db<{ id: number; name: string; workspace_id: number | null }[]>`
      SELECT id, name, workspace_id FROM projects WHERE id = ANY(${ids}::int[])`).map((p) => [p.id, p]),
  );
  const subscribers = new Map<number, number[]>();
  for (const r of await db<{ project_id: number; user_id: number }[]>`
    SELECT project_id, user_id FROM subscribers WHERE project_id = ANY(${ids}::int[]) ORDER BY user_id`) {
    const list = subscribers.get(r.project_id);
    if (list) list.push(r.user_id);
    else subscribers.set(r.project_id, [r.user_id]);
  }
  for (const c of delayed) {
    const project = projects.get(c.projectId);
    await notify(
      db,
      subscribers.get(c.projectId) ?? [],
      {
        type: "project_delayed",
        entityType: "project",
        entityId: c.projectId,
        workspaceId: project?.workspace_id ?? null,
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
