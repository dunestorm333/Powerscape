import {
  nowInZone as sharedNowInZone,
  todayInZone as sharedTodayInZone,
  type ISODate,
  type LocalDateTime,
} from "@powerscape/shared";
import type { DB } from "../db/postgres.js";

/**
 * Time zones are per workspace: each workspace row carries its IANA zone, and every "today" or
 * "now" is computed in the zone of the workspace the work belongs to. Personal Board (no workspace)
 * uses its owner's current workspace's zone, falling back to the instance's own
 * (WORKSPACE_TIMEZONE). Zones are read from the database each time, never cached, so a change
 * made on another replica applies at once.
 */
let fallbackZone = "UTC";

/** The instance's own zone: what Personal Board uses when it has no workspace to take one from. */
export function setFallbackTimezone(zone: string): void {
  fallbackZone = zone;
}

/** A workspace's IANA zone; the instance's zone when there is no workspace (Personal Board). */
export async function workspaceZone(db: DB, workspaceId: number | null | undefined): Promise<string> {
  if (workspaceId == null) return fallbackZone;
  const [row] = await db<{ time_zone: string }[]>`SELECT time_zone FROM workspaces WHERE id = ${workspaceId}`;
  return row?.time_zone ?? fallbackZone;
}

/**
 * The zone Personal Board work uses: the signed-in user's current workspace's zone, falling back to the
 * earliest workspace (the Global Admin's) and then the instance's own.
 */
export async function personalZone(db: DB, userId: number | null | undefined): Promise<string> {
  if (userId != null) {
    const [row] = await db<{ time_zone: string | null }[]>`
      SELECT w.time_zone FROM users u LEFT JOIN workspaces w ON w.id = u.current_workspace_id WHERE u.id = ${userId}`;
    if (row?.time_zone) return row.time_zone;
  }
  const [row] = await db<{ time_zone: string }[]>`SELECT time_zone FROM workspaces ORDER BY id LIMIT 1`;
  return row?.time_zone ?? fallbackZone;
}

/** Today's calendar date in a zone. */
export function workspaceToday(zone: string, now: Date = new Date()): ISODate {
  return sharedTodayInZone(zone, now);
}

/** The current date and minute in a zone, "YYYY-MM-DDTHH:mm" (what reminders are compared with). */
export function workspaceNow(zone: string, now: Date = new Date()): LocalDateTime {
  return sharedNowInZone(zone, now);
}

/** The zone a project's dates and reminders are read in: its workspace's, or for Personal Board its owner's. */
export async function projectZone(db: DB, projectId: number): Promise<string> {
  const [row] = await db<{ workspace_id: number | null; personal_owner_id: number | null }[]>`
    SELECT workspace_id, personal_owner_id FROM projects WHERE id = ${projectId}`;
  if (row?.workspace_id != null) return workspaceZone(db, row.workspace_id);
  return personalZone(db, row?.personal_owner_id ?? null);
}
