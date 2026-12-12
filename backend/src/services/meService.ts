import { validNotificationOverrides, type MeDTO } from "@powerscape/shared";
import type { DB } from "../db/postgres.js";
import { backgroundUrl } from "./backgroundService.js";
import { toUserDTO, type UserRow } from "./authService.js";
import { pendingEmailChange } from "./emailChangeService.js";
import { effectiveSettings, loadTemplate } from "./notificationPreferences.js";
import { currentWorkspaceId } from "./workspaceService.js";

/** The signed-in user's own account: the public fields, their notification preferences, any pending
 * email change, and the workspace they are working in (resolved, so it is never stale). */
export async function buildMe(db: DB, row: UserRow, mailConfigured: boolean): Promise<MeDTO> {
  const template = await loadTemplate(db);
  return {
    ...toUserDTO(row),
    currentWorkspaceId: await currentWorkspaceId(db, row),
    mailConfigured,
    experimentalFeatures: row.experimental_features,
    notificationSettings: effectiveSettings(row, template),
    notificationOverrides: validNotificationOverrides(row.notification_settings),
    notificationTemplate: template,
    pendingEmailChange: await pendingEmailChange(db, row.id),
    backgroundUrl: backgroundUrl(row.background_key),
    backgroundEnabled: row.background_enabled,
  };
}
