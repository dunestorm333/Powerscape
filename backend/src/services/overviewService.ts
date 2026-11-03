import type { SearchKind, SearchResultsDTO, SearchTaskHit, SearchScope, TeamOverviewDTO, TeamOverviewUserDTO } from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";
import type { UserRow } from "./authService.js";
import { workspaceNow } from "./workspaceTime.js";

const SEARCH_LIMIT = 8;

/** Roadmap projects the user can see (admins: all), archived, personal and backlog ones excluded. */
const ACCESSIBLE_PROJECTS = `
  SELECT p.id FROM projects p
  WHERE p.status <> 'archived' AND p.personal_owner_id IS NULL AND p.is_backlog = 0
    AND (? = 1
         OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = ?)
         OR EXISTS (SELECT 1 FROM subscribers s WHERE s.project_id = p.id AND s.user_id = ?))`;

/** Projects whose tasks the user can see in search and the team overview: roadmap plus the shared backlog. */
const TASK_PROJECTS = `
  SELECT p.id FROM projects p
  WHERE p.status <> 'archived'
    AND (p.is_backlog = 1
         OR (p.personal_owner_id IS NULL
             AND (? = 1
                  OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = ?)
                  OR EXISTS (SELECT 1 FROM subscribers s WHERE s.project_id = p.id AND s.user_id = ?))))`;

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
       WHERE t.project_id IN (${TASK_PROJECTS})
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
export function search(db: DB, user: UserRow, rawQuery: string, scope?: SearchScope, owners: readonly number[] = [], kinds?: readonly SearchKind[]): SearchResultsDTO {
  const q = rawQuery.trim();
  const empty: SearchResultsDTO = { tasks: [], tags: [], projects: [], phases: [], members: [] };
  // Owners narrow the roadmap's tasks; the board only ever holds the user's own.
  const ownerIds = scope === "board" ? [] : [...new Set(owners)].filter((id) => Number.isInteger(id) && id > 0);
  // An empty query lists only when kinds were asked for (the "@", "#", "%" and "!" prefixes) or owners narrow the tasks.
  const wanted = kinds && kinds.length > 0 ? new Set<SearchKind>(kinds) : null;
  const include = (kind: SearchKind) =>
    (wanted === null || wanted.has(kind)) && (q !== "" || (wanted?.has(kind) ?? false) || (kind === "tasks" && ownerIds.length > 0));
  if (!q && ownerIds.length === 0 && wanted === null) return empty;
  const escaped = escapeLike(q);
  const contains = `%${escaped}%`;
  const prefix = `${escaped}%`;
  const access = accessArgs(user);
  const roadmap = scope !== "board" ? 1 : 0;
  const board = scope !== "roadmap" ? 1 : 0;
  // Prefix matches first, then alphabetical (case-insensitive), then id for stability.
  const order = (col: string) => `ORDER BY ${col} NOT LIKE ? ESCAPE '\\', ${col} COLLATE NOCASE, id LIMIT ${SEARCH_LIMIT}`;

  const tasks = !include("tasks") ? ([] as Record<string, never>[]) : db
    .prepare(
      `SELECT t.id, t.title, t.status, t.reminder_at, t.project_id, p.name AS project_name,
              t.phase_id, ph.name AS phase_name, (p.personal_owner_id IS NOT NULL) AS is_personal,
              (p.is_backlog = 1) AS is_backlog
       FROM tasks t
       JOIN projects p ON p.id = t.project_id
       JOIN project_phases ph ON ph.id = t.phase_id
       WHERE t.title LIKE ? ESCAPE '\\'
         AND ((? = 1 AND t.project_id IN (${TASK_PROJECTS})) OR (? = 1 AND p.personal_owner_id = ?))
         ${ownerIds.length > 0 ? `AND t.owner_id IN (${ownerIds.map(() => "?").join(",")})` : ""}
       ORDER BY t.title NOT LIKE ? ESCAPE '\\', t.title COLLATE NOCASE, t.id LIMIT ${SEARCH_LIMIT}`,
    )
    .all(contains, roadmap, ...access, board, user.id, ...ownerIds, prefix) as Record<string, never>[];

  const tags = !include("tags") ? [] : db
    .prepare(
      `SELECT id, name, color FROM tags
       WHERE name LIKE ? ESCAPE '\\'
         AND (? = 0 OR EXISTS (
               SELECT 1 FROM task_tags tt JOIN tasks t ON t.id = tt.task_id JOIN projects p ON p.id = t.project_id
               WHERE tt.tag_id = tags.id
                 AND ((? = 1 AND t.project_id IN (${TASK_PROJECTS})) OR (? = 1 AND p.personal_owner_id = ?))))
       ${order("name")}`,
    )
    .all(contains, scope ? 1 : 0, roadmap, ...access, board, user.id, prefix) as { id: number; name: string; color: string }[];

  const projects = !include("projects") ? [] : db
    .prepare(
      `SELECT id, name, color_tag, status FROM projects
       WHERE name LIKE ? ESCAPE '\\' AND ? = 1 AND id IN (${ACCESSIBLE_PROJECTS}) ${order("name")}`,
    )
    .all(contains, roadmap, ...access, prefix) as { id: number; name: string; color_tag: string; status: string }[];

  const phases = !include("phases") ? [] : db
    .prepare(
      `SELECT ph.id, ph.name, ph.project_id, p.name AS project_name
       FROM project_phases ph JOIN projects p ON p.id = ph.project_id
       WHERE ph.name LIKE ? ESCAPE '\\' AND ? = 1 AND ph.project_id IN (${ACCESSIBLE_PROJECTS})
       ORDER BY ph.name NOT LIKE ? ESCAPE '\\', ph.name COLLATE NOCASE, ph.id LIMIT ${SEARCH_LIMIT}`,
    )
    .all(contains, roadmap, ...access, prefix) as { id: number; name: string; project_id: number; project_name: string }[];

  // Roadmap tasks have owners everyone on the roadmap can see (as in the Team Overview).
  const members = !include("members") || scope === "board"
    ? []
    : (db
        .prepare(
          `SELECT id, display_name FROM users
           WHERE is_active = 1 AND display_name LIKE ? ESCAPE '\\'
           ORDER BY display_name NOT LIKE ? ESCAPE '\\', display_name COLLATE NOCASE, id LIMIT ${SEARCH_LIMIT}`,
        )
        .all(contains, prefix) as { id: number; display_name: string }[]);

  return {
    members: members.map((m) => ({ id: m.id, displayName: m.display_name })),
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
      isBacklog: r.is_backlog === 1,
    })),
    tags,
    projects: projects.map((r) => ({ id: r.id, name: r.name, colorTag: r.color_tag, status: r.status })),
    phases: phases.map((r) => ({ id: r.id, name: r.name, projectId: r.project_id, projectName: r.project_name })),
  };
}

/** The roadmap tasks carrying a tag, in projects the user can see (never anyone's personal board). */
export function tasksWithTag(db: DB, user: UserRow, tagId: number): SearchTaskHit[] {
  const rows = db
    .prepare(
      `SELECT t.id, t.title, t.status, t.reminder_at, t.project_id, p.name AS project_name,
              t.phase_id, ph.name AS phase_name, (p.is_backlog = 1) AS is_backlog
       FROM task_tags tt
       JOIN tasks t ON t.id = tt.task_id
       JOIN projects p ON p.id = t.project_id
       JOIN project_phases ph ON ph.id = t.phase_id
       WHERE tt.tag_id = ? AND t.project_id IN (${TASK_PROJECTS})
       ORDER BY p.name COLLATE NOCASE, ph.order_index, t.id`,
    )
    .all(tagId, ...accessArgs(user)) as Record<string, any>[];
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    reminderAt: r.reminder_at,
    projectId: r.project_id,
    projectName: r.project_name,
    phaseId: r.phase_id,
    phaseName: r.phase_name,
    isPersonal: false,
    isBacklog: r.is_backlog === 1,
  }));
}
