import { TASK_PRIORITIES, taskIdQuery, type TaskPriority } from "@powerscape/shared";
import type { SearchCompletion, SearchIdHit, SearchKind, SearchResultsDTO, SearchTaskHit, SearchScope, TeamOverviewDTO, TeamOverviewUserDTO } from "@powerscape/shared";
import { readTransaction, type DB } from "../db/postgres.js";
import { entersWorkspace, projectRoleFor } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { workspaceNow, workspaceZone } from "./workspaceTime.js";

const SEARCH_LIMIT = 8;

/**
 * Roadmap projects of a workspace the user can see: all of them when they may enter it, none
 * otherwise; archived, personal and backlog ones excluded.
 */
export function accessibleProjects(db: DB, workspaceId: number | null, canEnter: boolean) {
  return db`
    SELECT p.id FROM projects p
    WHERE ${canEnter}::boolean AND p.status <> 'archived' AND p.workspace_id = ${workspaceId}::int
      AND NOT p.is_backlog AND NOT p.is_team_board`;
}

/** Projects of a workspace whose tasks the user can see in search and the team overview: roadmap plus its backlog. */
export function taskProjects(db: DB, workspaceId: number | null, canEnter: boolean) {
  return db`
    SELECT p.id FROM projects p
    WHERE ${canEnter}::boolean AND p.status <> 'archived' AND p.workspace_id = ${workspaceId}::int AND NOT p.is_team_board`;
}

/**
 * A workspace's Team Overview: its active members and their tasks in it. `now` is the current
 * date and minute in the workspace's time zone; a task is overdue once its reminder has been reached.
 */
export async function teamOverview(db: DB, user: UserRow, workspaceId: number | null, now?: string): Promise<TeamOverviewDTO> {
  if (workspaceId === null) return { users: [] };
  const canEnter = await entersWorkspace(db, user, workspaceId);
  now ??= workspaceNow(await workspaceZone(db, workspaceId));
  const { users, rows } = await readTransaction(db, async (db) => ({
    users: await db<{ id: number; display_name: string }[]>`
      SELECT u.id, u.display_name FROM users u JOIN workspace_members wm ON wm.user_id = u.id AND wm.workspace_id = ${workspaceId}
      WHERE u.is_active ORDER BY u.id`,
    rows: await db<
      {
        owner_id: number;
        project_id: number;
        project_name: string;
        color: string | null;
        open_tasks: number;
        done_tasks: number;
        overdue_tasks: number;
      }[]
    >`
      SELECT t.owner_id, t.project_id, p.name AS project_name, pt.color,
             COUNT(*) FILTER (WHERE t.status <> 'done') AS open_tasks,
             COUNT(*) FILTER (WHERE t.status = 'done') AS done_tasks,
             COUNT(*) FILTER (WHERE t.status <> 'done' AND t.parent_id IS NULL AND t.reminder_at <= ${now}::timestamp) AS overdue_tasks
      FROM tasks t
      JOIN projects p ON p.id = t.project_id
      LEFT JOIN project_tags pt ON pt.id = p.primary_tag_id
      WHERE t.project_id IN (${taskProjects(db, workspaceId, canEnter)}) AND t.archived_at IS NULL
      GROUP BY t.owner_id, t.project_id, p.name, pt.color`,
  }));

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
        color: r.color,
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

/**
 * The non-archived task (or sub-task) with this id, when the user can see it: on their own board,
 * or in a project of any workspace they belong to that isn't archived. Null otherwise, so an id
 * the user can't see looks the same as one that doesn't exist.
 */
async function visibleTaskById(db: DB, user: UserRow, id: number): Promise<SearchIdHit | null> {
  const [r] = await db<Record<string, any>[]>`
    SELECT t.id, t.title, t.status, CASE WHEN t.parent_id IS NULL THEN t.priority END AS priority, t.reminder_at, t.project_id, p.name AS project_name,
           t.phase_id, ph.name AS phase_name, (p.personal_owner_id IS NOT NULL) AS is_personal, p.is_backlog, p.is_team_board, p.workspace_id
    FROM tasks t
    JOIN projects p ON p.id = t.project_id
    JOIN project_phases ph ON ph.id = t.phase_id
    WHERE t.id = ${id} AND t.archived_at IS NULL AND p.status <> 'archived'`;
  if (!r || (await projectRoleFor(db, user, r.project_id)) === null) return null;
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    priority: r.priority,
    reminderAt: r.reminder_at,
    projectId: r.project_id,
    projectName: r.project_name,
    phaseId: r.phase_id,
    phaseName: r.phase_name,
    isPersonal: r.is_personal,
    isBacklog: r.is_backlog,
    isTeamBoard: r.is_team_board,
    workspaceId: r.is_personal ? null : r.workspace_id,
  };
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Ids the tasks are narrowed by, each list matching with "any" and the lists combining with "and". */
export interface SearchNarrow {
  tags?: readonly number[];
  projects?: readonly number[];
  phases?: readonly number[];
  /** Open (not marked complete) or complete results only; tags and members have no completion and are dropped. */
  completion?: SearchCompletion;
  /** Tasks with any of these priorities; a sub-task goes by its parent's, as it does for tags. */
  priorities?: readonly TaskPriority[];
}

/**
 * `scope` limits the results: "roadmap" covers roadmap tasks, projects and phases the user can see
 * and the tags in use on them; "backlog" covers the backlog's tasks and their tags; "board"
 * covers only the user's own personal board (its tasks and the tags on them); "team-board" covers
 * the workspace's Team Board. Without a scope, or with "all", all four are searched. Matching is case-insensitive. `owners` and `narrow` filter
 * the task results themselves (the pickers — tags, projects, phases, members — stay browsable so
 * more filters can be added); nothing here changes what any view shows. `narrow.completion` keeps
 * only open or only complete tasks, projects and phases: a task is complete when done, a project
 * when its status is completed, and a phase when it has tasks and every one is done (an empty phase
 * has completed nothing, so it counts as open). Tags and members have no completion state, so none
 * are returned while it is set. `narrow.priorities` keeps only tasks of those priorities.
 *
 * A query of "#" and a number ("#116") also looks that task up by id in `taskById`, in any of the
 * user's workspaces and regardless of the scope and filters, so it can be jumped to directly;
 * unless kinds leave out tasks. The text matches still follow, minus that task.
 */
export async function search(db: DB, user: UserRow, workspaceId: number | null, rawQuery: string, searchScope?: SearchScope, owners: readonly number[] = [], kinds?: readonly SearchKind[], narrow: SearchNarrow = {}): Promise<SearchResultsDTO> {
  const q = rawQuery.trim();
  // "all" is the same as no scope: the roadmap, the backlog and the user's board together.
  const scope = searchScope === "all" ? undefined : searchScope;
  const empty: SearchResultsDTO = { tasks: [], tags: [], projects: [], phases: [], members: [] };
  const clean = (ids: readonly number[] | undefined) => [...new Set(ids ?? [])].filter((id) => Number.isInteger(id) && id > 0 && id <= 2 ** 31 - 1);
  // Owners narrow the roadmap's tasks; the board only ever holds the user's own.
  const ownerIds = scope === "board" ? [] : clean(owners);
  // Projects and phases only exist on the roadmap; the backlog and the board have hidden ones the search never offers.
  const onRoadmap = scope === undefined || scope === "roadmap";
  const tagIds = clean(narrow.tags);
  const projectIds = onRoadmap ? clean(narrow.projects) : [];
  const phaseIds = onRoadmap ? clean(narrow.phases) : [];
  const completion = narrow.completion === "open" || narrow.completion === "complete" ? narrow.completion : null;
  const priorities = [...new Set(narrow.priorities ?? [])].filter((p) => (TASK_PRIORITIES as readonly string[]).includes(p));
  const narrowing = ownerIds.length > 0 || tagIds.length > 0 || projectIds.length > 0 || phaseIds.length > 0 || completion !== null || priorities.length > 0;
  // An empty query lists only when kinds were asked for (the "@", "&", "%" and "!" prefixes) or the filters narrow the tasks.
  const wanted = kinds && kinds.length > 0 ? new Set<SearchKind>(kinds) : null;
  const include = (kind: SearchKind) =>
    (wanted === null || wanted.has(kind)) &&
    (completion === null || (kind !== "tags" && kind !== "members")) && (q !== "" || (wanted?.has(kind) ?? false) || (kind === "tasks" && narrowing));
  if (!q && !narrowing && wanted === null) return empty;
  const escaped = escapeLike(q);
  const contains = `%${escaped}%`;
  const prefix = `${escaped}%`;
  const roadmap = scope === undefined || scope === "roadmap";
  const backlog = scope === undefined || scope === "backlog";
  const board = scope === undefined || scope === "board";
  const teamBoard = scope === undefined || scope === "team-board";
  // Prefix matches first, then alphabetical (case-insensitive), then id for stability.

  const canEnter = await entersWorkspace(db, user, workspaceId);
  const wantedId = wanted === null || wanted.has("tasks") ? taskIdQuery(q) : null;
  return readTransaction(db, async (db) => {
    const taskById = wantedId === null ? null : await visibleTaskById(db, user, wantedId);
    const tasks = !include("tasks")
      ? []
      : await db<Record<string, any>[]>`
          SELECT t.id, t.title, t.status, CASE WHEN t.parent_id IS NULL THEN t.priority END AS priority, t.reminder_at, t.project_id, p.name AS project_name,
                 t.phase_id, ph.name AS phase_name, (p.personal_owner_id IS NOT NULL) AS is_personal, p.is_backlog, p.is_team_board
          FROM tasks t
          JOIN projects p ON p.id = t.project_id
          JOIN project_phases ph ON ph.id = t.phase_id
          WHERE t.archived_at IS NULL AND t.title ILIKE ${contains}
            AND ((${roadmap}::boolean AND NOT p.is_backlog AND t.project_id IN (${taskProjects(db, workspaceId, canEnter)}))
                 OR (${backlog}::boolean AND p.is_backlog AND t.project_id IN (${taskProjects(db, workspaceId, canEnter)}))
                 OR (${board}::boolean AND p.personal_owner_id = ${user.id})
                 OR (${teamBoard}::boolean AND p.is_team_board AND p.workspace_id = ${workspaceId}::int))
            ${ownerIds.length > 0 ? db`AND t.owner_id = ANY(${ownerIds}::int[])` : db``}
            ${tagIds.length > 0 ? db`AND EXISTS (SELECT 1 FROM task_tags tt WHERE tt.task_id = COALESCE(t.parent_id, t.id) AND tt.tag_id = ANY(${tagIds}::int[]))` : db``}
            ${projectIds.length > 0 ? db`AND t.project_id = ANY(${projectIds}::int[])` : db``}
            ${phaseIds.length > 0 ? db`AND t.phase_id = ANY(${phaseIds}::int[])` : db``}
            ${completion === null ? db`` : completion === "complete" ? db`AND t.status = 'done'` : db`AND t.status <> 'done'`}
            ${priorities.length > 0 ? db`AND EXISTS (SELECT 1 FROM tasks pt WHERE pt.id = COALESCE(t.parent_id, t.id) AND pt.priority = ANY(${priorities}::text[]))` : db``}
          ORDER BY t.title NOT ILIKE ${prefix}, lower(t.title), t.id LIMIT ${SEARCH_LIMIT}`;

    const tags = !include("tags")
      ? []
      : await db<{ id: number; name: string; color: string }[]>`
          SELECT id, name::text AS name, color FROM tags
          WHERE name ILIKE ${contains}
            AND ((${board}::boolean AND owner_user_id = ${user.id})
                 OR ((${roadmap}::boolean OR ${backlog}::boolean OR ${teamBoard}::boolean) AND workspace_id = ${workspaceId}::int))
            AND (${scope === undefined}::boolean OR EXISTS (
                  SELECT 1 FROM task_tags tt JOIN tasks t ON t.id = tt.task_id JOIN projects p ON p.id = t.project_id
                  WHERE tt.tag_id = tags.id AND t.archived_at IS NULL AND t.parent_id IS NULL
                    AND ((${roadmap}::boolean AND NOT p.is_backlog AND t.project_id IN (${taskProjects(db, workspaceId, canEnter)}))
                         OR (${backlog}::boolean AND p.is_backlog AND t.project_id IN (${taskProjects(db, workspaceId, canEnter)}))
                         OR (${board}::boolean AND p.personal_owner_id = ${user.id})
                         OR (${teamBoard}::boolean AND p.is_team_board AND p.workspace_id = ${workspaceId}::int))))
          ORDER BY name NOT ILIKE ${prefix}, lower(name), id LIMIT ${SEARCH_LIMIT}`;

    const projects = !include("projects") || !roadmap
      ? []
      : await db<{ id: number; name: string; color: string | null; status: string }[]>`
          SELECT p.id, p.name, pt.color, p.status FROM projects p LEFT JOIN project_tags pt ON pt.id = p.primary_tag_id
          WHERE p.name ILIKE ${contains} AND p.id IN (${accessibleProjects(db, workspaceId, canEnter)})
            ${completion === null ? db`` : completion === "complete" ? db`AND p.status = 'completed'` : db`AND p.status <> 'completed'`}
          ORDER BY p.name NOT ILIKE ${prefix}, lower(p.name), p.id LIMIT ${SEARCH_LIMIT}`;

    const phases = !include("phases") || !roadmap
      ? []
      : await db<{ id: number; name: string; project_id: number; project_name: string }[]>`
          SELECT ph.id, ph.name, ph.project_id, p.name AS project_name
          FROM project_phases ph JOIN projects p ON p.id = ph.project_id
          WHERE ph.name ILIKE ${contains} AND ph.archived_at IS NULL AND ph.project_id IN (${accessibleProjects(db, workspaceId, canEnter)})
            ${completion === null ? db`` : db`AND ${completion === "complete"}::boolean = (
                  EXISTS (SELECT 1 FROM tasks t WHERE t.phase_id = ph.id AND t.archived_at IS NULL)
                  AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.phase_id = ph.id AND t.archived_at IS NULL AND t.status <> 'done'))`}
          ORDER BY ph.name NOT ILIKE ${prefix}, lower(ph.name), ph.id LIMIT ${SEARCH_LIMIT}`;

    // Roadmap tasks have owners everyone on the roadmap can see (as in the Team Overview).
    const members = !include("members") || scope === "board"
      ? []
      : await db<{ id: number; display_name: string }[]>`
          SELECT u.id, u.display_name FROM users u
          JOIN workspace_members wm ON wm.user_id = u.id AND wm.workspace_id = ${workspaceId}::int
          WHERE u.is_active AND u.display_name ILIKE ${contains}
          ORDER BY u.display_name NOT ILIKE ${prefix}, lower(u.display_name), u.id LIMIT ${SEARCH_LIMIT}`;

    return {
      members: members.map((m) => ({ id: m.id, displayName: m.display_name })),
      taskById,
      tasks: tasks.filter((r) => r.id !== taskById?.id).map((r) => ({
        id: r.id,
        title: r.title,
        status: r.status,
        priority: r.priority,
        reminderAt: r.reminder_at,
        projectId: r.project_id,
        projectName: r.project_name,
        phaseId: r.phase_id,
        phaseName: r.phase_name,
        isPersonal: r.is_personal,
        isBacklog: r.is_backlog,
        isTeamBoard: r.is_team_board,
      })),
      tags: tags.map((t) => ({ id: t.id, name: t.name, color: t.color })),
      projects: projects.map((r) => ({ id: r.id, name: r.name, color: r.color, status: r.status })),
      phases: phases.map((r) => ({ id: r.id, name: r.name, projectId: r.project_id, projectName: r.project_name })),
    } as SearchResultsDTO;
  });
}

/** The roadmap and backlog tasks carrying a workspace tag, in projects the user can see (never anyone's personal board). */
export async function tasksWithTag(db: DB, user: UserRow, tagId: number): Promise<SearchTaskHit[]> {
  const [tag] = await db<{ workspace_id: number | null }[]>`SELECT workspace_id FROM tags WHERE id = ${tagId}`;
  const workspaceId = tag?.workspace_id ?? null;
  if (workspaceId === null || !(await entersWorkspace(db, user, workspaceId))) return [];
  const rows = await db<Record<string, any>[]>`
    SELECT t.id, t.title, t.status, t.priority, t.reminder_at, t.project_id, p.name AS project_name,
           t.phase_id, ph.name AS phase_name, p.is_backlog
    FROM task_tags tt
    JOIN tasks t ON t.id = tt.task_id
    JOIN projects p ON p.id = t.project_id
    JOIN project_phases ph ON ph.id = t.phase_id
    WHERE tt.tag_id = ${tagId} AND t.archived_at IS NULL AND t.parent_id IS NULL AND t.project_id IN (${taskProjects(db, workspaceId, true)})
    ORDER BY lower(p.name), ph.order_index, t.id`;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    priority: r.priority,
    reminderAt: r.reminder_at,
    projectId: r.project_id,
    projectName: r.project_name,
    phaseId: r.phase_id,
    phaseName: r.phase_name,
    isPersonal: false,
    isBacklog: r.is_backlog,
    isTeamBoard: false,
  }));
}
