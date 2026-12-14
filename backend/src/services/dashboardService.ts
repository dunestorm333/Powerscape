import {
  DASHBOARD_MOVED_DAYS,
  DASHBOARD_NEEDS_YOU_LIMIT,
  DASHBOARD_UPCOMING_WORKING_DAYS,
  NEEDS_YOU_REASONS,
  PHASE_ESCALATIONS,
  datePart,
  dueStatus,
  incompleteUpstream,
  isPhaseComplete,
  notificationText,
  phaseEscalation,
  progressOf,
  projectProgress,
  type DashboardDTO,
  type DashboardMovedDTO,
  type DashboardProjectDTO,
  type DashboardScope,
  type DashboardTaskDTO,
  type DashboardUpcomingDTO,
  type NeedsYouReason,
  type NotificationType,
  type PhaseEscalation,
  type Progress,
  type ProjectStatus,
  type TaskPriority,
  type TaskStatus,
} from "@powerscape/shared";
import { readTransaction, type DB } from "../db/postgres.js";
import { administersWorkspace, entersWorkspace, visibleProjectSql } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { accessibleProjects, taskProjects, teamOverview } from "./overviewService.js";
import { workspaceNow, workspaceZone } from "./workspaceTime.js";
import { loadCalendar } from "./workspaceSettingsService.js";

const MOVED_KINDS: readonly DashboardMovedDTO["kind"][] = ["project_delayed", "phase_unblocked", "project_schedule_conflict", "phase_overdue"];
const MOVED_LIMIT = 15;
/** Team load lists people above this multiple of the average open count. */
const TEAM_LOAD_FACTOR = 1.5;
/** Delay notifications this close together with the same cause came from one move. */
const SAME_MOVE_MS = 5000;

interface TaskRow {
  id: number;
  title: string;
  status: TaskStatus;
  priority: TaskPriority | null;
  reminder_at: string | null;
  is_pinned: boolean;
  owner_id: number | null;
  owner_name: string | null;
  project_id: number;
  project_name: string;
  phase_id: number;
  phase_name: string;
}

interface PhaseRow {
  id: number;
  project_id: number;
  name: string;
  start_date: string | null;
  end_date: string | null;
  order_index: number;
  total: number;
  done: number;
}

interface ProjectRow {
  id: number;
  name: string;
  status: ProjectStatus;
  color: string | null;
  start_date: string;
  end_date: string;
}

interface BlockerRow {
  task_id: number;
  kind: "task" | "phase";
  id: number;
  title: string;
  visible: boolean;
}

interface NotificationRow {
  type: DashboardMovedDTO["kind"];
  payload: Record<string, unknown>;
  created_at: string;
}

const payloadId = (p: Record<string, unknown>, key: string): number | null => {
  const v = p[key];
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
};
const payloadStr = (p: Record<string, unknown>, key: string): string | null => {
  const v = p[key];
  return typeof v === "string" ? v : null;
};

const escalationRank = (e: PhaseEscalation) => PHASE_ESCALATIONS.indexOf(e);

/**
 * The Home dashboard for a workspace. `mine` covers the user's own top-level tasks and the projects
 * they own or are a member of; `workspace` covers everything in it they can see (the Team overview's
 * visibility). Personal Board work is never included.
 */
export async function dashboard(db: DB, user: UserRow, workspaceId: number | null, scope: DashboardScope): Promise<DashboardDTO> {
  return readTransaction(db, async (db) => {
    const canEnter = await entersWorkspace(db, user, workspaceId);
    const isAdmin = await administersWorkspace(db, user, workspaceId);
    const now = workspaceNow(await workspaceZone(db, workspaceId));
    const today = datePart(now);
    const cal = await loadCalendar(db, workspaceId);
    const mine = scope === "mine";

    const tasks = await db<TaskRow[]>`
      SELECT t.id, t.title, t.status, t.priority, t.reminder_at, t.is_pinned, t.owner_id, u.display_name AS owner_name,
             t.project_id, p.name AS project_name, t.phase_id, ph.name AS phase_name
      FROM tasks t
      JOIN projects p ON p.id = t.project_id
      JOIN project_phases ph ON ph.id = t.phase_id
      LEFT JOIN users u ON u.id = t.owner_id
      WHERE t.parent_id IS NULL AND t.archived_at IS NULL AND t.status <> 'done'
        AND t.project_id IN (${taskProjects(db, workspaceId, canEnter)})
        ${mine ? db`AND t.owner_id = ${user.id}` : db``}
      ORDER BY t.id`;
    const taskIds = tasks.map((t) => t.id);

    // Open blocker tasks, and blocking phases with an open task (a phase is done once all its tasks are).
    const blockers = taskIds.length === 0
      ? []
      : await db<BlockerRow[]>`
          SELECT b.blocked_task_id AS task_id, 'task' AS kind, bt.id, bt.title, ${visibleProjectSql(db, user)} AS visible
          FROM task_blockers b JOIN tasks bt ON bt.id = b.blocker_task_id JOIN projects p ON p.id = bt.project_id
          WHERE b.blocked_task_id = ANY(${taskIds}::int[]) AND bt.status <> 'done' AND bt.archived_at IS NULL
          UNION ALL
          SELECT b.task_id, 'phase' AS kind, ph.id, ph.name AS title, ${visibleProjectSql(db, user)} AS visible
          FROM task_phase_blockers b JOIN project_phases ph ON ph.id = b.phase_id JOIN projects p ON p.id = ph.project_id
          WHERE b.task_id = ANY(${taskIds}::int[])
            AND EXISTS (SELECT 1 FROM tasks t WHERE t.phase_id = ph.id AND t.archived_at IS NULL AND t.status <> 'done')
          ORDER BY kind DESC, id`;
    const blockedBy = new Map<number, NonNullable<DashboardTaskDTO["blockedBy"]>>();
    for (const b of blockers) {
      const list = blockedBy.get(b.task_id) ?? [];
      list.push({ kind: b.kind, id: b.id, title: b.visible ? b.title : "" });
      blockedBy.set(b.task_id, list);
    }

    // Every live phase the user can see in the workspace, with the progress the roadmap shows (sub-tasks included).
    const phases = await db<PhaseRow[]>`
      SELECT ph.id, ph.project_id, ph.name, ph.start_date, ph.end_date, ph.order_index,
             COUNT(t.id) AS total, COUNT(t.id) FILTER (WHERE t.status = 'done') AS done
      FROM project_phases ph LEFT JOIN tasks t ON t.phase_id = ph.id AND t.archived_at IS NULL
      WHERE ph.archived_at IS NULL AND ph.project_id IN (${taskProjects(db, workspaceId, canEnter)})
      GROUP BY ph.id
      ORDER BY ph.start_date NULLS LAST, ph.order_index, ph.id`;
    const dependencies = (
      await db<{ source_phase_id: number; target_phase_id: number }[]>`
        SELECT d.source_phase_id, d.target_phase_id FROM phase_dependencies d
        JOIN project_phases t ON t.id = d.target_phase_id JOIN project_phases s ON s.id = d.source_phase_id
        WHERE t.archived_at IS NULL AND s.archived_at IS NULL AND t.project_id IN (${taskProjects(db, workspaceId, canEnter)})`
    ).map((d) => ({ sourcePhaseId: d.source_phase_id, targetPhaseId: d.target_phase_id }));
    const progressOfPhase = new Map<number, Progress>(phases.map((p) => [p.id, progressOf(p.done, p.total)]));
    const complete = new Map([...progressOfPhase].map(([id, p]) => [id, isPhaseComplete(p)]));
    const locked = (phaseId: number) => incompleteUpstream(phaseId, dependencies, complete).length > 0;

    const projectRows = await db<ProjectRow[]>`
      SELECT p.id, p.name, p.status, pt.color, p.start_date, COALESCE(p.actual_end_date, p.predicted_end_date) AS end_date
      FROM projects p LEFT JOIN project_tags pt ON pt.id = p.primary_tag_id
      WHERE p.id IN (${accessibleProjects(db, workspaceId, canEnter)}) AND p.status IN ('active', 'planning')
        ${mine ? db`AND (p.owner_id = ${user.id} OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = ${user.id}))` : db``}`;

    // Tiles, from the tasks in scope.
    const due = new Map(tasks.map((t) => [t.id, dueStatus({ reminderAt: t.reminder_at, done: false, now })]));
    const tiles: DashboardDTO["tiles"] = {
      openTasks: tasks.length,
      overdueTasks: tasks.filter((t) => due.get(t.id) === "overdue").length,
      dueTodayTasks: tasks.filter((t) => due.get(t.id) === "due_today").length,
      behindPhases: 0,
      overduePhases: 0,
      blockedOnTask: tasks.filter((t) => blockedBy.get(t.id)?.some((b) => b.kind === "task")).length,
      blockedOnPhase: tasks.filter((t) => blockedBy.get(t.id)?.some((b) => b.kind === "phase")).length,
      unread: 0,
      unreadMentions: 0,
    };

    // Needs you: each task under its first matching reason.
    const reasonOf = (t: TaskRow): NeedsYouReason | null => {
      const status = due.get(t.id);
      if (status === "overdue") return "overdue";
      if (status === "due_today") return "due_today";
      if (t.priority === "high") return "high_priority";
      if (t.status === "review") return "in_review";
      return null;
    };
    const needing = tasks
      .map((t) => ({ t, reason: reasonOf(t) }))
      .filter((x): x is { t: TaskRow; reason: NeedsYouReason } => x.reason !== null)
      .sort(
        (a, b) =>
          NEEDS_YOU_REASONS.indexOf(a.reason) - NEEDS_YOU_REASONS.indexOf(b.reason) ||
          Number(b.t.is_pinned) - Number(a.t.is_pinned) ||
          (a.t.reminder_at ?? "￿").localeCompare(b.t.reminder_at ?? "￿") ||
          a.t.id - b.t.id,
      );
    const shown = needing.slice(0, DASHBOARD_NEEDS_YOU_LIMIT);
    const shownIds = shown.map((x) => x.t.id);
    const tagsByTask = new Map<number, DashboardTaskDTO["tags"]>();
    if (shownIds.length > 0) {
      for (const r of await db<{ task_id: number; id: number; name: string; color: string }[]>`
        SELECT tt.task_id, g.id, g.name::text AS name, g.color FROM task_tags tt JOIN tags g ON g.id = tt.tag_id
        WHERE tt.task_id = ANY(${shownIds}::int[]) ORDER BY lower(g.name), g.id`) {
        const list = tagsByTask.get(r.task_id) ?? [];
        list.push({ id: r.id, name: r.name, color: r.color });
        tagsByTask.set(r.task_id, list);
      }
    }
    const needsYou: DashboardTaskDTO[] = shown.map(({ t, reason }) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      priority: t.priority,
      reminderAt: t.reminder_at,
      dueStatus: due.get(t.id) ?? null,
      reason,
      isPinned: t.is_pinned,
      ownerId: t.owner_id,
      ownerName: t.owner_name,
      projectId: t.project_id,
      projectName: t.project_name,
      phaseId: t.phase_id,
      phaseName: t.phase_name,
      phaseLocked: locked(t.phase_id),
      blockedBy: blockedBy.get(t.id) ?? null,
      tags: tagsByTask.get(t.id) ?? [],
    }));

    // Portfolio health and the phase tiles, over the active and planning projects in scope.
    const phasesOf = new Map<number, PhaseRow[]>();
    for (const p of phases) {
      const list = phasesOf.get(p.project_id) ?? [];
      list.push(p);
      phasesOf.set(p.project_id, list);
    }
    const projects: DashboardProjectDTO[] = projectRows.map((p) => {
      const dated = (phasesOf.get(p.id) ?? []).filter((ph) => ph.start_date !== null);
      let escalation: PhaseEscalation = "on_track";
      for (const ph of dated) {
        const e = phaseEscalation({ startDate: ph.start_date, endDate: ph.end_date }, progressOfPhase.get(ph.id)!, today, cal);
        if (e === "behind") tiles.behindPhases++;
        if (e === "overdue") tiles.overduePhases++;
        if (escalationRank(e) > escalationRank(escalation)) escalation = e;
      }
      const current = dated.find((ph) => !complete.get(ph.id));
      return {
        id: p.id,
        name: p.name,
        status: p.status,
        color: p.color,
        // Tasks in an unscheduled phase don't count, as on the roadmap.
        progress: projectProgress(dated.map((ph) => progressOfPhase.get(ph.id)!)),
        escalation,
        startDate: p.start_date,
        endDate: p.end_date,
        currentPhase: current ? { id: current.id, name: current.name, endDate: current.end_date } : null,
      };
    });
    projects.sort(
      (a, b) =>
        escalationRank(b.escalation) - escalationRank(a.escalation) ||
        (a.endDate ?? "￿").localeCompare(b.endDate ?? "￿") ||
        a.id - b.id,
    );

    // Upcoming: starts and ends from today through the working-day horizon.
    const horizon = cal.addWorkingDays(today, DASHBOARD_UPCOMING_WORKING_DAYS);
    const inWindow = (d: string | null): d is string => d !== null && d >= today && d <= horizon;
    const upcoming: DashboardUpcomingDTO[] = [];
    for (const p of projectRows) {
      const base = { projectId: p.id, projectName: p.name };
      if (inWindow(p.start_date)) upcoming.push({ date: p.start_date, kind: "project_start", ...base, phaseId: null, phaseName: null });
      if (inWindow(p.end_date)) upcoming.push({ date: p.end_date, kind: "project_end", ...base, phaseId: null, phaseName: null });
      for (const ph of phasesOf.get(p.id) ?? []) {
        const phase = { ...base, phaseId: ph.id, phaseName: ph.name };
        if (inWindow(ph.start_date)) upcoming.push({ date: ph.start_date, kind: "phase_start", ...phase });
        if (inWindow(ph.end_date)) upcoming.push({ date: ph.end_date, kind: "phase_end", ...phase });
      }
    }
    const KIND_ORDER: DashboardUpcomingDTO["kind"][] = ["project_start", "phase_start", "phase_end", "project_end"];
    upcoming.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.projectName.localeCompare(b.projectName) ||
        a.projectId - b.projectId ||
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        (a.phaseId ?? 0) - (b.phaseId ?? 0),
    );

    // The user's own notifications: unread counts across all of them, as the bell shows.
    const [counts] = await db<{ unread: number; mentions: number }[]>`
      SELECT COUNT(*) AS unread, COUNT(*) FILTER (WHERE type = 'comment_mention') AS mentions
      FROM notifications WHERE user_id = ${user.id} AND read_at IS NULL`;
    tiles.unread = counts?.unread ?? 0;
    tiles.unreadMentions = counts?.mentions ?? 0;

    const movedRows = await db<NotificationRow[]>`
      SELECT type, payload, created_at FROM notifications
      WHERE user_id = ${user.id} AND workspace_id = ${workspaceId}::int AND type = ANY(${MOVED_KINDS as string[]}::text[])
        AND created_at >= now() - make_interval(days => ${DASHBOARD_MOVED_DAYS}::int)
      ORDER BY created_at DESC, id DESC LIMIT ${MOVED_LIMIT}`;
    // One schedule move notifies every project it delays in turn: same cause, moments apart.
    const sameMove = (a: NotificationRow, b: NotificationRow) =>
      payloadId(a.payload, "causeProjectId") === payloadId(b.payload, "causeProjectId") &&
      Math.abs(Date.parse(a.created_at) - Date.parse(b.created_at)) <= SAME_MOVE_MS;
    const shiftOf = (r: NotificationRow) => {
      const oldEnd = payloadStr(r.payload, "oldEnd");
      const newEnd = payloadStr(r.payload, "newEnd");
      const projectId = payloadId(r.payload, "projectId");
      if (projectId === null || oldEnd === null || newEnd === null) return null;
      return { projectId, projectName: payloadStr(r.payload, "projectName") ?? "", days: cal.workingDaysBetween(oldEnd, newEnd) };
    };
    const moved: DashboardMovedDTO[] = movedRows.map((r) => {
      const shifted =
        r.type !== "project_delayed"
          ? []
          : movedRows
              .filter((o) => o.type === "project_delayed" && sameMove(o, r))
              .map(shiftOf)
              .filter((s) => s !== null);
      return {
        kind: r.type,
        at: r.created_at,
        text: notificationText({ type: r.type as NotificationType, payload: r.payload }).title,
        projectId: payloadId(r.payload, "projectId"),
        phaseId: payloadId(r.payload, "phaseId"),
        shifted,
      };
    });

    let teamLoad: DashboardDTO["teamLoad"] = null;
    if (isAdmin) {
      const { users } = await teamOverview(db, user, workspaceId, now);
      const averageOpen = users.length === 0 ? 0 : users.reduce((n, u) => n + u.openTasks, 0) / users.length;
      teamLoad = {
        averageOpen: Math.round(averageOpen * 10) / 10,
        people: users
          .filter((u) => u.overdueTasks > 0 || u.openTasks > TEAM_LOAD_FACTOR * averageOpen)
          .map((u) => ({ userId: u.userId, displayName: u.displayName, openTasks: u.openTasks, overdueTasks: u.overdueTasks })),
      };
    }

    return { scope, now, tiles, needsYou, needsYouTotal: needing.length, projects, upcoming, moved, teamLoad };
  });
}
