import type { SearchResultsDTO, SearchScope, TeamOverviewDTO, TeamOverviewUserDTO } from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";
import type { UserRow } from "./authService.js";
import { workspaceNow } from "./workspaceTime.js";

const SEARCH_LIMIT = 8;

/** Roadmap projects the user can see (admins: all), archived and personal ones excluded. */
const ACCESSIBLE_PROJECTS = `
  SELECT p.id FROM projects p
  WHERE p.status <> 'archived' AND p.personal_owner_id IS NULL
    AND (? = 1
         OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = ?)
         OR EXISTS (SELECT 1 FROM subscribers s WHERE s.project_id = p.id AND s.user_id = ?))`;

function accessArgs(user: UserRow): [number, number, number] {
  return [user.system_role === "admin" ? 1 : 0, user.id, user.id];
}

/** `now` is the current date and minute in the workspace time zone; a task is overdue once its reminder has been reached. */
export function teamOverview(db: DB, user: UserRow, now = workspaceNow()): TeamOverviewDTO {
  const users = db
    .prepare("SELECT id, display_name FROM users WHERE is_active = 1")
    .all() as { id: number; display_name: string }[];
  const rows = db
    .prepare(
      `SELECT t.owner_id, t.project_id, p.name AS project_name, p.color_tag,
              SUM(t.status <> 'done') AS open_tasks,
              SUM(t.status = 'done') AS done_tasks,
              SUM(t.status <> 'done' AND t.parent_id IS NULL AND t.reminder_at <= ?) AS overdue_tasks
       FROM tasks t
       JOIN projects p ON p.id = t.project_id
       WHERE t.project_id IN (${ACCESSIBLE_PROJECTS})
       GROUP BY t.owner_id, t.project_id`,
    )
    .all(now, ...accessArgs(user)) as {
    owner_id: number;
    project_id: number;
    project_name: string;
    color_tag: string;
    open_tasks: number;
    done_tasks: number;
    overdue_tasks: number;
  }[];

  const byUser = new Map<number, TeamOverviewUserDTO>(
    users.map((u) => [
      u.id,
      { userId: u.id, displayName: u.display_name, openTasks: 0, doneTasks: 0, overdueTasks: 0, openByProject: [] },
    ]),
  );
  for (const r of rows) {
    const entry = byUser.get(r.owner_id);
    if (!entry) continue; // deactivated owner
    entry.openTasks += r.open_tasks;
    entry.doneTasks += r.done_tasks;
    entry.overdueTasks += r.overdue_tasks;
    if (r.open_tasks > 0) {
      entry.openByProject.push({
        projectId: r.project_id,
        projectName: r.project_name,
        colorTag: r.color_tag,
        openTasks: r.open_tasks,
      });
    }
  }
  const result = [...byUser.values()];
  for (const u of result) {
    u.openByProject.sort((a, b) => b.openTasks - a.openTasks || a.projectName.localeCompare(b.projectName));
  }
  result.sort((a, b) => b.openTasks - a.openTasks || a.displayName.localeCompare(b.displayName));
  return { users: result };
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * `scope` limits the results: "roadmap" covers roadmap tasks, projects and phases the user can see
 * and the tags in use on them; "board" covers only the user's own personal board (its tasks and the
 * tags on them). Without a scope, both are searched.
 */
export function search(db: DB, user: UserRow, rawQuery: string, scope?: SearchScope): SearchResultsDTO {
  const q = rawQuery.trim();
  const empty: SearchResultsDTO = { tasks: [], tags: [], projects: [], phases: [] };
  if (!q) return empty;
  const escaped = escapeLike(q);
  const contains = `%${escaped}%`;
  const prefix = `${escaped}%`;
  const access = accessArgs(user);
  const roadmap = scope !== "board" ? 1 : 0;
  const board = scope !== "roadmap" ? 1 : 0;
  // Prefix matches first, then alphabetical (case-insensitive), then id for stability.
  const order = (col: string) => `ORDER BY ${col} NOT LIKE ? ESCAPE '\\', ${col} COLLATE NOCASE, id LIMIT ${SEARCH_LIMIT}`;

  const tasks = db
    .prepare(
      `SELECT t.id, t.title, t.status, t.reminder_at, t.project_id, p.name AS project_name,
              t.phase_id, ph.name AS phase_name, (p.personal_owner_id IS NOT NULL) AS is_personal
       FROM tasks t
       JOIN projects p ON p.id = t.project_id
       JOIN project_phases ph ON ph.id = t.phase_id
       WHERE t.title LIKE ? ESCAPE '\\'
         AND ((? = 1 AND t.project_id IN (${ACCESSIBLE_PROJECTS})) OR (? = 1 AND p.personal_owner_id = ?))
       ORDER BY t.title NOT LIKE ? ESCAPE '\\', t.title COLLATE NOCASE, t.id LIMIT ${SEARCH_LIMIT}`,
    )
    .all(contains, roadmap, ...access, board, user.id, prefix) as Record<string, never>[];

  const tags = db
    .prepare(
      `SELECT id, name, color FROM tags
       WHERE name LIKE ? ESCAPE '\\'
         AND (? = 0 OR EXISTS (
               SELECT 1 FROM task_tags tt JOIN tasks t ON t.id = tt.task_id JOIN projects p ON p.id = t.project_id
               WHERE tt.tag_id = tags.id
                 AND ((? = 1 AND t.project_id IN (${ACCESSIBLE_PROJECTS})) OR (? = 1 AND p.personal_owner_id = ?))))
       ${order("name")}`,
    )
    .all(contains, scope ? 1 : 0, roadmap, ...access, board, user.id, prefix) as { id: number; name: string; color: string }[];

  const projects = db
    .prepare(
      `SELECT id, name, color_tag, status FROM projects
       WHERE name LIKE ? ESCAPE '\\' AND ? = 1 AND id IN (${ACCESSIBLE_PROJECTS}) ${order("name")}`,
    )
    .all(contains, roadmap, ...access, prefix) as { id: number; name: string; color_tag: string; status: string }[];

  const phases = db
    .prepare(
      `SELECT ph.id, ph.name, ph.project_id, p.name AS project_name
       FROM project_phases ph JOIN projects p ON p.id = ph.project_id
       WHERE ph.name LIKE ? ESCAPE '\\' AND ? = 1 AND ph.project_id IN (${ACCESSIBLE_PROJECTS})
       ORDER BY ph.name NOT LIKE ? ESCAPE '\\', ph.name COLLATE NOCASE, ph.id LIMIT ${SEARCH_LIMIT}`,
    )
    .all(contains, roadmap, ...access, prefix) as { id: number; name: string; project_id: number; project_name: string }[];

  return {
    tasks: tasks.map((r: any) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      reminderAt: r.reminder_at,
      projectId: r.project_id,
      projectName: r.project_name,
      phaseId: r.phase_id,
      phaseName: r.phase_name,
      isPersonal: r.is_personal === 1,
    })),
    tags,
    projects: projects.map((r) => ({ id: r.id, name: r.name, colorTag: r.color_tag, status: r.status })),
    phases: phases.map((r) => ({ id: r.id, name: r.name, projectId: r.project_id, projectName: r.project_name })),
  };
}
