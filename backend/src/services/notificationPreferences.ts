import {
  applyNotificationEdit,
  notificationSettingsEditSchema,
  resolveNotificationSettings,
  validNotificationOverrides,
  type NotificationSettings,
  type NotificationTemplateDTO,
} from "@powerscape/shared";
import { json, transaction, type DB } from "../db/postgres.js";
import { requireSystemAdmin } from "./accessService.js";
import { announceChange } from "./changeStream.js";
import type { UserRow } from "./authService.js";

/**
 * Notification preferences, resolved in one place: the built-in defaults, then the workspace
 * template (`workspace_settings.notification_template`), then the user's own overrides
 * (`users.notification_settings`, only the keys they changed). Everything that delivers a
 * notification, and the Profile page, reads settings through `effectiveSettings`.
 */

/** The template as stored: only what an admin changed. */
async function storedTemplate(db: DB): Promise<unknown> {
  const [row] = await db<{ notification_template: unknown }[]>`SELECT notification_template FROM workspace_settings`;
  return row?.notification_template ?? {};
}

/** The workspace template, resolved over the built-in defaults. */
export async function loadTemplate(db: DB): Promise<NotificationSettings> {
  return resolveNotificationSettings(await storedTemplate(db));
}

/** A user's effective settings: their overrides over the template. */
export function effectiveSettings(user: Pick<UserRow, "notification_settings">, template: NotificationSettings): NotificationSettings {
  return resolveNotificationSettings(user.notification_settings, template);
}

export async function getTemplate(db: DB): Promise<NotificationTemplateDTO> {
  const stored = await storedTemplate(db);
  return { settings: resolveNotificationSettings(stored), customised: validNotificationOverrides(stored) };
}

/** Edits the template (system admins); a `null` value restores that setting's built-in default. Users' overrides are never touched. */
export async function updateTemplate(db: DB, admin: UserRow, input: unknown): Promise<NotificationTemplateDTO> {
  requireSystemAdmin(admin);
  const edit = notificationSettingsEditSchema.parse(input);
  return transaction(db, async (tx) => {
    const next = applyNotificationEdit(await storedTemplate(tx), edit);
    await tx`
      INSERT INTO workspace_settings (id, notification_template) VALUES (true, ${json(tx, next)}::jsonb)
      ON CONFLICT (id) DO UPDATE SET notification_template = EXCLUDED.notification_template, updated_at = now()`;
    await announceChange(tx, "workspace", admin.id);
    return getTemplate(tx);
  });
}
