import { validNotificationOverrides, type MeDTO } from "@powerscape/shared";
import type { DB } from "../db/postgres.js";
import { toUserDTO, type UserRow } from "./authService.js";
import { pendingEmailChange } from "./emailChangeService.js";
import { effectiveSettings, loadTemplate } from "./notificationPreferences.js";

/** The signed-in user's own account: the public fields, their notification preferences and any pending email change. */
export async function buildMe(db: DB, row: UserRow, mailConfigured: boolean): Promise<MeDTO> {
  const template = await loadTemplate(db);
  return {
    ...toUserDTO(row),
    mailConfigured,
    notificationSettings: effectiveSettings(row, template),
    notificationOverrides: validNotificationOverrides(row.notification_settings),
    notificationTemplate: template,
    emailNotifications: row.email_notifications,
    pendingEmailChange: await pendingEmailChange(db, row.id),
  };
}
