import type { SearchResultsDTO, TeamOverviewDTO, TeamOverviewUserDTO } from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";
import type { UserRow } from "./authService.js";
import { loadCardStatusExtras } from "./phaseService.js";
import { workspaceToday } from "./workspaceTime.js";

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

export function teamOverview(db: DB, user: UserRow, today = workspaceToday()): TeamOverviewDTO {
  const users = db
    .prepare("SELECT id, display_name FROM users WHERE is_active = 1")
    .all() as { id: number; display_name: string }[];
  const rows = db
    .prepare(
      `SELECT t.owner_id, t.project_id, p.name AS project_name, p.color_tag,
              SUM(t.status <> 'done') AS open_tasks,
              SUM(t.status = 'done') AS done_tasks,
              SUM(t.status <> 'done' AND t.due_date < ?) AS overdue_tasks
       FROM tasks t
       JOIN projects p ON p.id = t.project_id
       WHERE t.project_id IN (${ACCESSIBLE_PROJECTS})
       GROUP BY t.owner_id, t.project_id`,
    )
    .all(today, ...accessArgs(user)) as {
    owner_id: number;
    project_id: number;
    project_name: string;
    color_tag: string;
    open_tasks: number;
    done_tasks: number;
    overdue_tasks: number;
  }[];

  // A sub-task shared by linked cards counts once per card; the shared row carries the holder's
  // status, so the other cards add their own entries (their owner, due date and status).
  const key = (o: number, p: number) => `${o}:${p}`;
  const grouped = new Map(rows.map((r) => [key(r.owner_id, r.project_id), r]));
  const accessible = new Set(
    (db.prepare(`SELECT id FROM (${ACCESSIBLE_PROJECTS})`).pluck().all(...accessArgs(user)) as number[]),
  );
  for (const e of loadCardStatusExtras(db, null)) {
    if (!accessible.has(e.project_id)) continue;
    let r = grouped.get(key(e.owner_id, e.project_id));
    if (!r) {
      const p = db.prepare("SELECT name, color_tag FROM projects WHERE id = ?").get(e.project_id) as { name: string; color_tag: string };
      r = { owner_id: e.owner_id, project_id: e.project_id, project_name: p.name, color_tag: p.color_tag, open_tasks: 0, done_tasks: 0, overdue_tasks: 0 };
      grouped.set(key(e.owner_id, e.project_id), r);
      rows.push(r);
    }
    if (e.status === "done") r.done_tasks++;
    else {
      r.open_tasks++;
      if (e.due_date < today) r.overdue_tasks++;
    }
  }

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

export function search(db: DB, user: UserRow, rawQuery: string): SearchResultsDTO {
  const q = rawQuery.trim();
  const empty: SearchResultsDTO = { tasks: [], tags: [], projects: [], phases: [] };
  if (!q) return empty;
  const escaped = escapeLike(q);
  const contains = `%${escaped}%`;
  const prefix = `${escaped}%`;
  const access = accessArgs(user);
  // Prefix matches first, then alphabetical (case-insensitive), then id for stability.
  const order = (col: string) => `ORDER BY ${col} NOT LIKE ? ESCAPE '\\', ${col} COLLATE NOCASE, id LIMIT ${SEARCH_LIMIT}`;

  const tasks = db
    .prepare(
      `SELECT t.id, t.title, t.status, t.due_date, t.project_id, p.name AS project_name,
              t.phase_id, ph.name AS phase_name, (p.personal_owner_id IS NOT NULL) AS is_personal
       FROM tasks t
       JOIN projects p ON p.id = t.project_id
       JOIN project_phases ph ON ph.id = t.phase_id
       WHERE t.title LIKE ? ESCAPE '\\' AND (t.project_id IN (${ACCESSIBLE_PROJECTS}) OR p.personal_owner_id = ?)
       ORDER BY t.title NOT LIKE ? ESCAPE '\\', t.title COLLATE NOCASE, t.id LIMIT ${SEARCH_LIMIT}`,
    )
    .all(contains, ...access, user.id, prefix) as Record<string, never>[];

  const tags = db
    .prepare(`SELECT id, name, color FROM tags WHERE name LIKE ? ESCAPE '\\' ${order("name")}`)
    .all(contains, prefix) as { id: number; name: string; color: string }[];

  const projects = db
    .prepare(
      `SELECT id, name, color_tag, status FROM projects
       WHERE name LIKE ? ESCAPE '\\' AND id IN (${ACCESSIBLE_PROJECTS}) ${order("name")}`,
    )
    .all(contains, ...access, prefix) as { id: number; name: string; color_tag: string; status: string }[];

  const phases = db
    .prepare(
      `SELECT ph.id, ph.name, ph.project_id, p.name AS project_name
       FROM project_phases ph JOIN projects p ON p.id = ph.project_id
       WHERE ph.name LIKE ? ESCAPE '\\' AND ph.project_id IN (${ACCESSIBLE_PROJECTS})
       ORDER BY ph.name NOT LIKE ? ESCAPE '\\', ph.name COLLATE NOCASE, ph.id LIMIT ${SEARCH_LIMIT}`,
    )
    .all(contains, ...access, prefix) as { id: number; name: string; project_id: number; project_name: string }[];

  return {
    tasks: tasks.map((r: any) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      dueDate: r.due_date,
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
