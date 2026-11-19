import type { DB } from "../db/postgres.js";
import { forbidden } from "../errors.js";
import { projectRoleFor } from "../services/accessService.js";
import type { AuditRow } from "../services/auditService.js";
import type { UserRow } from "../services/authService.js";

/**
 * Project and phase dates only for owners and admins. Through MCP, only a project's
 * owner, a project admin or a system admin may change a project's or a phase's start or end date,
 * directly or through auto-shift: updating dates, moving a project or phase, creating a phase
 * (which sets its dates), adding a dependency that shifts dates. Editors keep date edits in the
 * app; this limits MCP only. Task reminders are not project or phase dates.
 *
 * Detection reads the audit rows a call wrote, so every path that changes a date is covered,
 * whatever the tool.
 */

interface DateValues {
  startDate?: string;
  predictedEndDate?: string;
  start_date?: string;
  end_date?: string | null;
  project_id?: number;
}

/**
 * The projects whose dates, or whose phases' dates, `rows` changed. Personal boards have no dates
 * (their phases' columns hold placeholders), so they never count.
 */
export async function projectsWithDateChanges(db: DB, rows: readonly AuditRow[]): Promise<number[]> {
  const projects = new Set<number>();
  for (const row of rows) {
    const before = (row.old_values ?? {}) as DateValues;
    const after = (row.new_values ?? {}) as DateValues;
    if (row.entity_type === "project") {
      if (before.startDate !== after.startDate || before.predictedEndDate !== after.predictedEndDate) {
        if (row.old_values !== null && row.new_values !== null) projects.add(row.entity_id);
      }
    } else if (row.entity_type === "phase") {
      // New roadmap phases are unscheduled; a dated one (an undone delete coming back) counts.
      if (row.action === "phase_created" && after.project_id !== undefined && after.start_date != null) projects.add(after.project_id);
      else if (row.old_values !== null && row.new_values !== null && (before.start_date !== after.start_date || before.end_date !== after.end_date)) {
        projects.add(after.project_id!);
      }
    }
  }
  if (projects.size === 0) return [];
  const dated = await db<{ id: number }[]>`
    SELECT id FROM projects WHERE id = ANY(${[...projects]}::int[]) AND personal_owner_id IS NULL ORDER BY id`;
  return dated.map((r) => r.id);
}

/** Whether `user` may change `projectId`'s dates through MCP: its owner, a project admin or a system admin. */
export async function mayChangeDates(db: DB, user: UserRow, projectId: number): Promise<boolean> {
  const [project] = await db<{ owner_id: number; personal_owner_id: number | null }[]>`
    SELECT owner_id, personal_owner_id FROM projects WHERE id = ${projectId}`;
  if (!project) return false;
  if (project.personal_owner_id !== null) return project.personal_owner_id === user.id;
  // System admins are project admins everywhere; owners are stored as admins too.
  return project.owner_id === user.id || (await projectRoleFor(db, user, projectId)) === "admin";
}

/** "the project's owner (Name)", or without the name when the project has no owner. */
async function ownerPhrase(db: DB, projectId: number): Promise<string> {
  const [row] = await db<{ name: string | null }[]>`
    SELECT u.display_name AS name FROM projects p LEFT JOIN users u ON u.id = p.owner_id WHERE p.id = ${projectId}`;
  return row?.name ? `the project's owner (${row.name})` : "the project's owner";
}

/** The refusal of a new phase, naming who can add one. */
export async function addPhaseMessage(db: DB, projectId: number): Promise<string> {
  return `Only ${await ownerPhrase(db, projectId)}, a project admin or a system admin can add phases to this project. Ask one of them to add it.`;
}

/** The refusal, naming who can make the change. */
export async function dateRuleMessage(db: DB, projectId: number): Promise<string> {
  const owner = await ownerPhrase(db, projectId);
  return `Through MCP, only ${owner}, a project admin or a system admin can change project and phase dates. Ask one of them, or make the change in the app.`;
}

/** The first of `projectIds` whose dates `user` may not change through MCP, or null. */
export async function firstDateRefusal(db: DB, user: UserRow, projectIds: readonly number[]): Promise<number | null> {
  for (const id of projectIds) if (!(await mayChangeDates(db, user, id))) return id;
  return null;
}

/** Throws the MCP date rule's 403 unless `user` may change the dates of every one of `projectIds`. */
export async function requireDatePermission(db: DB, user: UserRow, projectIds: readonly number[]): Promise<void> {
  const refused = await firstDateRefusal(db, user, projectIds);
  if (refused !== null) throw forbidden(await dateRuleMessage(db, refused));
}
