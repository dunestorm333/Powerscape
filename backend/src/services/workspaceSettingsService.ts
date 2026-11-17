import {
  workspaceCalendar,
  workspaceSettingsUpdateSchema,
  type ISODate,
  type WorkingCalendar,
  type WorkspaceSettingsDTO,
} from "@powerscape/shared";
import { nowISO, transaction, type DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireSystemAdmin } from "./accessService.js";
import { announceChange } from "./changeStream.js";
import type { UserRow } from "./authService.js";

/** The workspace's settings (Settings > General); the defaults when the row is missing. */
export async function getWorkspaceSettings(db: DB): Promise<WorkspaceSettingsDTO> {
  const [row] = await db<{ working_weekends: boolean; email_notifications: boolean }[]>`
    SELECT working_weekends, email_notifications FROM workspace_settings`;
  return { workingWeekends: row?.working_weekends ?? false, emailNotifications: row?.email_notifications ?? true };
}

/** Changes the workspace's settings; system admins only. */
export async function updateWorkspaceSettings(db: DB, user: UserRow, input: unknown): Promise<WorkspaceSettingsDTO> {
  requireSystemAdmin(user);
  const data = workspaceSettingsUpdateSchema.parse(input);
  return transaction(db, async (tx) => {
    if (data.workingWeekends !== undefined) {
      // An upsert: the row is created by its migration, but nothing depends on it still being there.
      await tx`
        INSERT INTO workspace_settings (id, working_weekends, updated_at) VALUES (true, ${data.workingWeekends}, ${nowISO()})
        ON CONFLICT (id) DO UPDATE SET working_weekends = EXCLUDED.working_weekends, updated_at = EXCLUDED.updated_at`;
      // The calendar shows up in every view's dates, so this change asks everyone to refetch all.
      await announceChange(tx, "workspace", user.id);
    }
    if (data.emailNotifications !== undefined) {
      await tx`
        INSERT INTO workspace_settings (id, email_notifications, updated_at) VALUES (true, ${data.emailNotifications}, ${nowISO()})
        ON CONFLICT (id) DO UPDATE SET email_notifications = EXCLUDED.email_notifications, updated_at = EXCLUDED.updated_at`;
      await announceChange(tx, "workspace", user.id);
    }
    return getWorkspaceSettings(tx);
  });
}

/** The calendar every schedule computation uses: Monday to Friday, or every day with working weekends. */
export async function loadCalendar(db: DB): Promise<WorkingCalendar> {
  return workspaceCalendar((await getWorkspaceSettings(db)).workingWeekends);
}

/**
 * Without working weekends, phases and projects start and end on weekdays: a date given for
 * either end that falls on a weekend is refused.
 */
export function requireWorkingDates(cal: WorkingCalendar, what: string, ...dates: (ISODate | null | undefined)[]): void {
  if (dates.some((d) => d != null && !cal.isWorkingDay(d))) {
    throw badRequest(`${what} can't start or end on a weekend. Turn on working weekends in Settings to allow it`);
  }
}

/** The dates of `[next, current]` pairs that change, so a date kept as it was is never refused. */
export function changedDates(...pairs: [ISODate | undefined, ISODate | null | undefined][]): ISODate[] {
  return pairs.flatMap(([next, current]) => (next !== undefined && next !== current ? [next] : []));
}
