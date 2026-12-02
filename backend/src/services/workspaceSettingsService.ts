import {
  workspaceCalendar,
  workspaceSettingsUpdateSchema,
  type ISODate,
  type WorkingCalendar,
  type WorkspaceSettingsDTO,
} from "@powerscape/shared";
import { nowISO, transaction, type DB } from "../db/postgres.js";
import { badRequest, forbidden, notFound } from "../errors.js";
import { administersWorkspace, requireSystemAdmin } from "./accessService.js";
import { announceChange } from "./changeStream.js";
import type { UserRow } from "./authService.js";

/** The calendar of the workspace a project belongs to (Personal Board: Monday to Friday, though it has no dates). */
export async function projectCalendar(db: DB, projectId: number): Promise<WorkingCalendar> {
  const [row] = await db<{ working_weekends: boolean | null }[]>`
    SELECT w.working_weekends FROM projects p LEFT JOIN workspaces w ON w.id = p.workspace_id WHERE p.id = ${projectId}`;
  return workspaceCalendar(row?.working_weekends ?? false);
}

/** projectCalendar for several projects in one query (an unknown id gets Monday to Friday, as there). */
export async function projectCalendars(db: DB, projectIds: readonly number[]): Promise<Map<number, WorkingCalendar>> {
  const ids = [...new Set(projectIds)];
  const rows =
    ids.length === 0
      ? []
      : await db<{ id: number; working_weekends: boolean | null }[]>`
          SELECT p.id, w.working_weekends FROM projects p LEFT JOIN workspaces w ON w.id = p.workspace_id WHERE p.id = ANY(${ids}::int[])`;
  const weekends = new Map(rows.map((r) => [r.id, r.working_weekends ?? false]));
  return new Map(ids.map((id) => [id, workspaceCalendar(weekends.get(id) ?? false)]));
}

/**
 * Settings > General: the current workspace's working calendar and time zone, plus the app-wide
 * master switch for notification emails. The calendar and zone live on the workspace row; the
 * email switch stays app-wide in `workspace_settings`.
 */
export async function getWorkspaceSettings(db: DB, workspaceId: number): Promise<WorkspaceSettingsDTO> {
  const [ws] = await db<{ working_weekends: boolean; time_zone: string; team_board_color: string }[]>`
    SELECT working_weekends, time_zone, team_board_color FROM workspaces WHERE id = ${workspaceId}`;
  if (!ws) throw notFound("Workspace not found");
  return { workingWeekends: ws.working_weekends, timeZone: ws.time_zone, teamBoardColor: ws.team_board_color, emailNotifications: await getEmailNotifications(db) };
}

/** The app-wide master email switch, read wherever a notification decides whether to mail. */
export async function getEmailNotifications(db: DB): Promise<boolean> {
  const [row] = await db<{ email_notifications: boolean }[]>`SELECT email_notifications FROM workspace_settings`;
  return row?.email_notifications ?? true;
}

/**
 * Changes the current workspace's calendar and zone (its admins and the Global Admin) and the
 * app-wide email switch (the Global Admin only).
 */
export async function updateWorkspaceSettings(db: DB, user: UserRow, workspaceId: number, input: unknown): Promise<WorkspaceSettingsDTO> {
  const data = workspaceSettingsUpdateSchema.parse(input);
  if (data.emailNotifications !== undefined) requireSystemAdmin(user);
  if (!(await administersWorkspace(db, user, workspaceId))) throw forbidden();
  return transaction(db, async (tx) => {
    if (data.workingWeekends !== undefined || data.timeZone !== undefined || data.teamBoardColor !== undefined) {
      const [current] = await tx<{ working_weekends: boolean; time_zone: string; team_board_color: string }[]>`
        SELECT working_weekends, time_zone, team_board_color FROM workspaces WHERE id = ${workspaceId} FOR UPDATE`;
      if (!current) throw notFound("Workspace not found");
      await tx`
        UPDATE workspaces
        SET working_weekends = ${data.workingWeekends ?? current.working_weekends},
            time_zone = ${data.timeZone ?? current.time_zone},
            team_board_color = ${data.teamBoardColor?.toLowerCase() ?? current.team_board_color}
        WHERE id = ${workspaceId}`;
      // The calendar shows up in every view's dates, so this change asks everyone to refetch all.
      await announceChange(tx, "workspace", user.id, { workspaceId });
    }
    if (data.emailNotifications !== undefined) {
      await tx`
        INSERT INTO workspace_settings (id, email_notifications, updated_at) VALUES (true, ${data.emailNotifications}, ${nowISO()})
        ON CONFLICT (id) DO UPDATE SET email_notifications = EXCLUDED.email_notifications, updated_at = EXCLUDED.updated_at`;
      await announceChange(tx, "workspace", user.id);
    }
    return getWorkspaceSettings(tx, workspaceId);
  });
}

/** A workspace's calendar: Monday to Friday, or every day with working weekends. */
export async function loadCalendar(db: DB, workspaceId: number | null | undefined): Promise<WorkingCalendar> {
  if (workspaceId == null) return workspaceCalendar(false);
  const [row] = await db<{ working_weekends: boolean }[]>`SELECT working_weekends FROM workspaces WHERE id = ${workspaceId}`;
  return workspaceCalendar(row?.working_weekends ?? false);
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
