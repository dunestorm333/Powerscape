import { z } from "zod";
import {
  activityRangeBound,
  activityText,
  isoDate,
  projectStatus,
  taskPriority,
  taskStatus,
  type ActivityPageDTO,
  type DependencyDTO,
  type PhaseListDTO,
  type ProjectDTO,
  type TaskDTO,
  type TaskPriority,
} from "@powerscape/shared";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { projectRoleFor } from "../services/accessService.js";
import { projectActivity, taskActivity } from "../services/activityService.js";
import { listArchive } from "../services/archiveService.js";
import type { UserRow } from "../services/authService.js";
import { getBacklog } from "../services/backlogService.js";
import { listNotifications } from "../services/notificationService.js";
import { search } from "../services/overviewService.js";
import { getPersonalProject } from "../services/personalBoardService.js";
import { getTeamBoard } from "../services/teamBoardService.js";
import { getPhaseRow, listPhases, toTaskDTOs, type TaskRow } from "../services/phaseService.js";
import { getProjectDetail, listProjectMembers, listProjects } from "../services/projectService.js";
import { listProjectSubscribers, listTaskSubscribers } from "../services/subscriberService.js";
import { listProjectTags } from "../services/projectTagService.js";
import { listTags } from "../services/tagService.js";
import { currentWorkspaceId, listWorkspaces, requireWorkspace, resolveWorkspace } from "../services/workspaceService.js";
import { getTask, listPinnedTasks, listProjectTasks, listTasks } from "../services/taskService.js";
import { defineTool, type Tool } from "./registry.js";
import { commentPage } from "./commentTools.js";
import { compactTask, listedTasks, loadNames, MAX_LIMIT, namesForTasks, pageInput, paginate, shapeTasks, type Names, type Ref } from "./shape.js";
import { resolveUser, userRef } from "./writeShared.js";

/** Comments get_task returns when asked for them. */
const GET_TASK_COMMENTS = 20;

/**
 * The read tools. Each is a thin wrapper over the service a REST route uses, so it
 * sees exactly what the key's user sees in the app; filtering and paging happen on what the service
 * returned. All are `readOnly`, so a read-only key can use every one.
 */

const id = z.number().int().positive();
const workspaceIdInput = {
  workspaceId: id.optional().describe("Only this workspace (list_workspaces gives the ids); every workspace of yours when omitted"),
};
const projectIdInput = { projectId: id.describe("Project id (from list_projects or search)") };
const taskIdInput = { taskId: id.describe("Task id (from list_tasks, get_task or search)") };

// ---- Shaping helpers ----

export function shapeProject(p: ProjectDTO, names: Names) {
  return {
    id: p.id,
    workspaceId: p.workspaceId,
    name: p.name,
    description: p.description,
    status: p.status,
    owner: names.user(p.ownerId),
    startDate: p.startDate,
    predictedEndDate: p.predictedEndDate,
    actualStartDate: p.actualStartDate,
    actualEndDate: p.actualEndDate,
    color: p.color,
    tags: p.tagIds.map((t) => names.projectTag(t)),
    primaryTag: p.primaryTagId === null ? null : names.projectTag(p.primaryTagId),
    isPinned: p.isPinned,
    myRole: p.myRole,
  };
}

/** A project link, naming the other project only when the user can see it. */
async function shapeDependencies(db: DB, user: UserRow, deps: readonly DependencyDTO[]) {
  const projectIds = [...new Set(deps.flatMap((d) => [d.sourceProjectId, d.targetProjectId]))];
  const visible = new Set<number>();
  for (const pid of projectIds) if ((await projectRoleFor(db, user, pid)) !== null) visible.add(pid);
  const names = await loadNames(db, { projects: [...visible] });
  const ref = (pid: number): Ref => (visible.has(pid) ? names.project(pid) : { id: pid, name: "A project you can't see" });
  return deps.map((d) => ({
    id: d.id,
    /** The predecessor: `successor` starts (SS), or finishes (FF), or can start only after it finishes (FS). */
    predecessor: ref(d.sourceProjectId),
    successor: ref(d.targetProjectId),
    type: d.type,
    lagDays: d.lagDays,
  }));
}

function shapePhases(list: PhaseListDTO) {
  const name = new Map(list.phases.map((p) => [p.id, p.name]));
  const ref = (phaseId: number): Ref => ({ id: phaseId, name: name.get(phaseId) ?? "" });
  return {
    progress: list.progress,
    phases: list.phases.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      orderIndex: p.orderIndex,
      startDate: p.startDate,
      endDate: p.endDate,
      progress: p.progress,
      isBlocked: p.isBlocked,
      waitingOn: p.waitingOnIds.map((wid, i) => ({ id: wid, name: p.waitingOn[i] ?? "", direct: !p.waitingOnIndirectIds.includes(wid) })),
      escalation: p.escalation,
      unblockedAt: p.unblockedAt,
      taskCount: list.tasks.filter((t) => t.phaseId === p.id && t.parentId === null).length,
    })),
    dependencies: list.dependencies.map((d) => ({ id: d.id, predecessor: ref(d.sourcePhaseId), successor: ref(d.targetPhaseId) })),
  };
}

/** Filters any task list the way list_tasks, get_my_board and get_backlog accept. */
const taskFilterInput = {
  status: z.array(taskStatus).optional().describe("Only tasks with one of these statuses"),
  priority: z.array(taskPriority).optional().describe("Only top-level tasks with one of these priorities (sub-tasks have none)"),
  includeDone: z.boolean().default(true).describe("false hides done tasks (the Completion filter)"),
  ownerId: userRef.optional().describe('Only tasks this user owns: a user id, or "me"'),
  tagIds: z.array(id).optional().describe("Only tasks with any of these tags"),
  due: z.enum(["due_today", "overdue"]).optional().describe("Only tasks whose reminder is due today, or overdue"),
  compact: z
    .boolean()
    .default(false)
    .describe("Leaner results: each task's id, title, status, owner, project, phase, tags, reminder and sub-tasks only, with hasDescription on those that have a description (get_task reads it)"),
};

interface TaskFilter {
  status?: TaskDTO["status"][] | undefined;
  priority?: TaskPriority[] | undefined;
  includeDone: boolean;
  ownerId?: number | "me" | undefined;
  tagIds?: number[] | undefined;
  due?: "due_today" | "overdue" | undefined;
  phaseId?: number | undefined;
}

function filterTasks(user: UserRow, tasks: readonly TaskDTO[], f: TaskFilter): TaskDTO[] {
  const ownerId = f.ownerId === undefined ? undefined : resolveUser(user, f.ownerId);
  return tasks.filter(
    (t) =>
      (f.status === undefined || f.status.includes(t.status)) &&
      (f.priority === undefined || f.priority.length === 0 || (t.priority !== null && f.priority.includes(t.priority))) &&
      (f.includeDone || t.status !== "done") &&
      (ownerId === undefined || t.ownerId === ownerId) &&
      (f.tagIds === undefined || f.tagIds.length === 0 || t.tagIds.some((tag) => f.tagIds!.includes(tag))) &&
      (f.due === undefined || t.dueStatus === f.due) &&
      (f.phaseId === undefined || t.phaseId === f.phaseId),
  );
}

/** A paged task list: matching tasks with names, each top-level one carrying its sub-tasks from `all`. */
async function taskPage(
  db: DB,
  user: UserRow,
  all: readonly TaskDTO[],
  filter: TaskFilter & { compact?: boolean },
  page: { limit: number; offset: number },
) {
  const { items, total, nextOffset } = paginate(listedTasks(filterTasks(user, all, filter)), page);
  const listed = new Set(items.map((i) => i.id));
  const children = all.filter((t) => t.parentId !== null && listed.has(t.parentId));
  const names = await namesForTasks(db, [...items, ...children]);
  const tasks = shapeTasks(items, names, { all });
  return { tasks: filter.compact ? tasks.map(compactTask) : tasks, total, nextOffset };
}

function shapeActivity(page: ActivityPageDTO, perspective: "task" | "project") {
  return {
    entries: page.entries.map((e) => ({ ...e, text: activityText(e, { perspective }) })),
    total: page.total,
    nextCursor: page.nextCursor,
  };
}

const activityInput = {
  before: z.string().regex(/^\d+$/, "Must be a nextCursor from a previous page").optional().describe("A previous page's nextCursor, for older entries"),
  since: activityRangeBound.optional().describe("Only entries at or after this date (YYYY-MM-DD, UTC) or ISO timestamp"),
  until: activityRangeBound.optional().describe("Only entries up to this date (inclusive, YYYY-MM-DD, UTC) or ISO timestamp"),
};

// ---- Tools ----

const whoami = defineTool({
  name: "whoami",
  description: "The signed-in user (the API key's owner), the key itself, and your workspaces with the current one.",
  input: z.object({}).strict(),
  readOnly: true,
  handler: async ({ db, user, key }) => ({
    workspaces: await listWorkspaces(db, user),
    user: {
      id: user.id,
      displayName: user.display_name,
      email: user.email,
      systemRole: user.system_role,
      currentWorkspaceId: await currentWorkspaceId(db, user),
    },
    key: { id: key.id, name: key.name, readOnly: key.read_only, expiresAt: key.expires_at },
  }),
});

/** The workspaces a list tool covers: the one asked for (which the user must be in), else all of theirs. */
async function workspacesFor(db: DB, user: UserRow, workspaceId: number | undefined): Promise<number[]> {
  if (workspaceId !== undefined) return [await requireWorkspace(db, user, workspaceId)];
  return (await listWorkspaces(db, user)).map((w) => w.id);
}

/** Every workspace's roadmap projects the user can see, merged. */
async function projectsAcross(db: DB, user: UserRow, includeArchived: boolean, workspaceId: number | undefined) {
  const lists = await Promise.all((await workspacesFor(db, user, workspaceId)).map((ws) => listProjects(db, user, includeArchived, ws)));
  return { projects: lists.flatMap((l) => l.projects), dependencies: lists.flatMap((l) => l.dependencies) };
}

const listWorkspacesTool = defineTool({
  name: "list_workspaces",
  description: "Your workspaces (id, name, your role in each) and which one is current: where new projects and backlog tasks go by default.",
  input: z.object({}).strict(),
  readOnly: true,
  handler: async ({ db, user }) => ({
    workspaces: await listWorkspaces(db, user),
    currentWorkspaceId: await currentWorkspaceId(db, user),
  }),
});

const listProjectsTool = defineTool({
  name: "list_projects",
  description: "Roadmap projects the user can see across their workspaces, with dates, status, progress and tags; filterable and paged.",
  input: z
    .object({
      ...workspaceIdInput,
      query: z.string().trim().max(200).optional().describe("Only projects whose name contains this (case-insensitive)"),
      status: z.array(projectStatus).optional().describe("Only projects with one of these statuses"),
      includeArchived: z.boolean().default(false).describe("Also list archived projects"),
      tagIds: z.array(id).optional().describe("Only projects carrying any of these project tags (list_project_tags gives the ids)"),
      ownerId: userRef.optional().describe('Only projects this user owns: a user id, or "me"'),
      pinned: z.boolean().optional().describe("Only pinned (true) or unpinned (false) projects"),
      ...pageInput,
    })
    .strict(),
  readOnly: true,
  handler: async ({ db, user }, input) => {
    const includeArchived = input.includeArchived || (input.status?.includes("archived") ?? false);
    const list = await projectsAcross(db, user, includeArchived, input.workspaceId);
    const q = input.query?.toLowerCase();
    const matching = list.projects.filter(
      (p) =>
        (!q || p.name.toLowerCase().includes(q)) &&
        (input.status === undefined || input.status.includes(p.status)) &&
        (input.tagIds === undefined || input.tagIds.length === 0 || p.tagIds.some((t) => input.tagIds!.includes(t))) &&
        (input.ownerId === undefined || p.ownerId === resolveUser(user, input.ownerId)) &&
        (input.pinned === undefined || p.isPinned === input.pinned),
    );
    const { items, total, nextOffset } = paginate(matching, input);
    const names = await loadNames(db, { users: items.map((p) => p.ownerId), projectTags: items.flatMap((p) => p.tagIds) });
    const listed = new Set(items.map((p) => p.id));
    const projectName = new Map(list.projects.map((p) => [p.id, p.name]));
    return {
      projects: items.map((p) => ({ ...shapeProject(p, names), progress: p.progress })),
      total,
      nextOffset,
      // Links touching a listed project, between projects the user can see.
      dependencies: list.dependencies
        .filter((d) => listed.has(d.sourceProjectId) || listed.has(d.targetProjectId))
        .map((d) => ({
          id: d.id,
          predecessor: { id: d.sourceProjectId, name: projectName.get(d.sourceProjectId) ?? "" },
          successor: { id: d.targetProjectId, name: projectName.get(d.targetProjectId) ?? "" },
          type: d.type,
          lagDays: d.lagDays,
        })),
    };
  },
});

const getProject = defineTool({
  name: "get_project",
  description:
    "One project's details: dates, status, owner, your role, its links to other projects and its members; include adds its phases (as list_phases) and its tasks (compact, first 200; list_tasks pages the rest) in the same call.",
  input: z
    .object({
      ...projectIdInput,
      include: z.array(z.enum(["phases", "tasks"])).optional().describe("Also return the project's phases and/or tasks"),
    })
    .strict(),
  readOnly: true,
  handler: async ({ db, user }, { projectId, include = [] }) => {
    const detail = await getProjectDetail(db, user, projectId);
    const names = await loadNames(db, { users: [detail.project.ownerId], projectTags: detail.project.tagIds });
    const list = include.length > 0 ? await listPhases(db, user, projectId) : null;
    return {
      project: shapeProject(detail.project, names),
      dependencies: await shapeDependencies(db, user, detail.dependencies),
      members: detail.members.map((m) => ({ id: m.userId, name: m.displayName, role: m.role, isOwner: m.isOwner })),
      ...(list && include.includes("phases") ? { phases: shapePhases(list) } : {}),
      ...(list && include.includes("tasks")
        ? { tasks: await taskPage(db, user, list.tasks, { includeDone: true, compact: true }, { limit: MAX_LIMIT, offset: 0 }) }
        : {}),
    };
  },
});

const listPhasesTool = defineTool({
  name: "list_phases",
  description: "A project's phases in order, with dates, progress, blocked state (what each waits on) and phase dependencies.",
  input: z.object(projectIdInput).strict(),
  readOnly: true,
  handler: async ({ db, user }, { projectId }) => shapePhases(await listPhases(db, user, projectId)),
});

const listTasksTool = defineTool({
  name: "list_tasks",
  description: "Tasks the user can see, by project, phase, owner, tag, status, priority or due status, with sub-tasks, tags and owner; paged.",
  input: z
    .object({
      projectId: id.optional().describe("Only this project's tasks (your Personal Board's id works too, from get_my_board)"),
      ...workspaceIdInput,
      phaseId: id.optional().describe("Only this phase's tasks"),
      ...taskFilterInput,
      ...pageInput,
    })
    .strict(),
  readOnly: true,
  handler: async ({ db, user }, input) => {
    let projectId = input.projectId;
    if (input.phaseId !== undefined) {
      // As in the app: a missing phase is "Phase not found", and one in a project the user can't
      // read is refused by the project's access check below.
      const phase = await getPhaseRow(db, input.phaseId);
      if (projectId !== undefined && projectId !== phase.project_id) throw badRequest("That phase isn't in that project");
      projectId = phase.project_id;
    }
    const all = await listTasks(db, user, {
      ...(projectId === undefined ? {} : { projectId }),
      ...(input.workspaceId === undefined ? {} : { workspaceId: input.workspaceId }),
    });
    return taskPage(db, user, all, input, input);
  },
});

const getTaskTool = defineTool({
  name: "get_task",
  description:
    "One task in full: description, status, owner, tags, reminder, sub-tasks (each with its description) and subscribers; includeComments adds its latest comments (as list_task_comments) in the same call.",
  input: z
    .object({
      ...taskIdInput,
      includeComments: z.boolean().default(false).describe(`Also return the latest ${GET_TASK_COMMENTS} comments (list_task_comments pages older ones)`),
    })
    .strict(),
  readOnly: true,
  handler: async ({ db, user }, { taskId, includeComments }) => {
    const task = await getTask(db, user, taskId);
    const subtasks = await toTaskDTOs(
      db,
      await db<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${task.id} AND archived_at IS NULL ORDER BY order_index, id`,
      user.id,
    );
    const subscribers = await listTaskSubscribers(db, user, taskId);
    const names = await namesForTasks(db, [task, ...subtasks]);
    return {
      task: shapeTasks([task], names, { all: subtasks, withDescription: true, withSubtaskDescriptions: true })[0]!,
      subscribers: subscribers.effective.map((s) => ({ id: s.userId, name: s.displayName, role: s.role, inherited: s.inherited })),
      ...(includeComments ? { comments: await commentPage(db, user, taskId, { limit: GET_TASK_COMMENTS }) } : {}),
    };
  },
});

const getMyBoard = defineTool({
  name: "get_my_board",
  description: "Your own Personal Board (personal Kanban): its columns and tasks, filterable and paged. Nobody else's board is reachable.",
  input: z.object({ ...taskFilterInput, phaseId: id.optional().describe("Only this column's tasks"), ...pageInput }).strict(),
  readOnly: true,
  handler: async ({ db, user }, input) => {
    const { project } = await getPersonalProject(db, user);
    const list = await listPhases(db, user, project.id);
    return {
      projectId: project.id,
      columns: list.phases.map((p) => ({ id: p.id, name: p.name, orderIndex: p.orderIndex, progress: p.progress })),
      ...(await taskPage(db, user, list.tasks, input, input)),
    };
  },
});

const getTeamBoardTool = defineTool({
  name: "get_team_board",
  description:
    "A workspace's Team Board (your current workspace's unless workspaceId is given): every unscheduled phase of the workspace, as columns with their tasks, filterable and paged. First the board's own columns (project null: a hidden shared project every member edits, whose projectId works with list_tasks and create_task), then each roadmap project's unscheduled phases, naming the project; those follow the project's rules (canEdit) and leave the board once scheduled. move_to_team_board puts a task in one of its own columns, move_on_team_board moves a task between any of its columns (across projects too), and link_team_board_phase links one of its own columns to a project.",
  input: z
    .object({
      workspaceId: id.optional().describe("The workspace (list_workspaces); your current one when omitted"),
      ...taskFilterInput,
      phaseId: id.optional().describe("Only this column's tasks"),
      ...pageInput,
    })
    .strict(),
  readOnly: true,
  handler: async ({ db, user }, input) => {
    const workspaceId = await requireWorkspace(db, user, input.workspaceId);
    const { project } = await getTeamBoard(db, user, workspaceId);
    const list = await listPhases(db, user, project.id);
    return {
      workspaceId,
      projectId: project.id,
      columns: list.phases.map((p) => ({
        id: p.id,
        name: p.name,
        project: p.board?.project ? { id: p.board.project.id, name: p.board.project.name } : null,
        canEdit: p.board?.canEdit ?? false,
        progress: p.progress,
      })),
      ...(await taskPage(db, user, list.tasks, input, input)),
    };
  },
});

const getBacklogTool = defineTool({
  name: "get_backlog",
  description: "A workspace's backlog (your current workspace's unless workspaceId is given), in its shared order; filterable and paged.",
  input: z
    .object({ workspaceId: id.optional().describe("The workspace (list_workspaces); your current one when omitted"), ...taskFilterInput, ...pageInput })
    .strict(),
  readOnly: true,
  handler: async ({ db, user }, input) => {
    const workspaceId = await requireWorkspace(db, user, input.workspaceId);
    const backlog = await getBacklog(db, user, workspaceId);
    return { workspaceId, projectId: backlog.projectId, phaseId: backlog.phase.id, ...(await taskPage(db, user, backlog.tasks, input, input)) };
  },
});

const listPinned = defineTool({
  name: "list_pinned_tasks",
  description: "Your Pinned list: open tasks you own and pinned, earliest reminder first; paged.",
  input: z.object({ ...pageInput }).strict(),
  readOnly: true,
  handler: async ({ db, user }, input) => {
    const { items, total, nextOffset } = paginate(await listPinnedTasks(db, user), input);
    return { tasks: shapeTasks(items, await namesForTasks(db, items)), total, nextOffset };
  },
});

/** The schedule calendar's longest range, so one call stays a reasonable size. */
const MAX_SCHEDULE_DAYS = 400;

const listSchedule = defineTool({
  name: "list_schedule",
  description: "The schedule calendar for a date range: projects and phases whose dates overlap it, and task reminders in it.",
  input: z
    .object({
      from: isoDate.describe("First day, YYYY-MM-DD"),
      to: isoDate.describe("Last day (inclusive), YYYY-MM-DD"),
      projectId: id.optional().describe("Only this project (its phases and tasks)"),
      ...workspaceIdInput,
      ...pageInput,
    })
    .strict()
    .refine((v) => v.from <= v.to, { message: "from must be on or before to", path: ["to"] })
    .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= MAX_SCHEDULE_DAYS, {
      message: `The range can be at most ${MAX_SCHEDULE_DAYS} days`,
      path: ["to"],
    }),
  readOnly: true,
  handler: async ({ db, user }, input) => {
    const overlaps = (start: string | null, end: string | null) => start !== null && start <= input.to && (end ?? start) >= input.from;
    let projects: ProjectDTO[];
    if (input.projectId !== undefined) {
      projects = [(await getProjectDetail(db, user, input.projectId)).project];
    } else {
      projects = (await projectsAcross(db, user, false, input.workspaceId)).projects.filter((p) => overlaps(p.startDate, p.predictedEndDate));
    }
    const phases = [];
    for (const p of projects) {
      for (const phase of (await listPhases(db, user, p.id)).phases) {
        if (!overlaps(phase.startDate, phase.endDate)) continue;
        phases.push({
          id: phase.id,
          name: phase.name,
          project: { id: p.id, name: p.name },
          startDate: phase.startDate,
          endDate: phase.endDate,
          isBlocked: phase.isBlocked,
          escalation: phase.escalation,
          progress: phase.progress,
        });
      }
    }
    // Reminders: the project's tasks, or every task the user can see plus their own board.
    let tasks: TaskDTO[];
    if (input.projectId !== undefined) {
      tasks = await listProjectTasks(db, user, input.projectId);
    } else {
      const board = await getPersonalProject(db, user);
      const scope = input.workspaceId === undefined ? {} : { workspaceId: input.workspaceId };
      tasks = [...(await listTasks(db, user, scope)), ...(await listProjectTasks(db, user, board.project.id))];
    }
    const due = tasks
      .filter((t) => t.reminderAt !== null && t.reminderAt.slice(0, 10) >= input.from && t.reminderAt.slice(0, 10) <= input.to)
      .sort((a, b) => a.reminderAt!.localeCompare(b.reminderAt!) || a.id - b.id);
    const { items, total, nextOffset } = paginate(due, input);
    const names = await namesForTasks(db, items);
    return {
      projects: projects
        .filter((p) => overlaps(p.startDate, p.predictedEndDate))
        .map((p) => ({ id: p.id, name: p.name, status: p.status, startDate: p.startDate, endDate: p.predictedEndDate })),
      phases,
      reminders: items.map((t) => ({
        task: { id: t.id, name: t.title },
        project: names.project(t.projectId),
        phase: names.phase(t.phaseId),
        owner: names.user(t.ownerId),
        status: t.status,
        reminderAt: t.reminderAt,
        dueStatus: t.dueStatus,
      })),
      total,
      nextOffset,
    };
  },
});

const searchTool = defineTool({
  name: "search",
  description: "The Search HUD: tasks, projects, phases, tags and members matching a query, with its scopes and filters (including open or complete only, and task priority). A query of \"#\" and a task id (\"#116\") also returns that task as taskById, from any of your workspaces whatever the scope or filters.",
  input: z
    .object({
      query: z.string().max(300).default("").describe('Text to match (case-insensitive); may be empty when kinds or filters are given. "#<id>" also looks that task up by id'),
      scope: z.enum(["all", "roadmap", "board", "backlog", "team-board"]).optional().describe("Where to search: everywhere (default), the roadmap, your Personal Board, the backlog, or the workspace's Team Board"),
      kinds: z.array(z.enum(["tasks", "members", "tags", "projects", "phases"])).optional().describe("Only these kinds of result"),
      ownerIds: z.array(userRef).optional().describe('Only tasks owned by any of these users (ids, or "me")'),
      tagIds: z.array(id).optional().describe("Only tasks with any of these tags"),
      projectIds: z.array(id).optional().describe("Only tasks in any of these projects"),
      phaseIds: z.array(id).optional().describe("Only tasks in any of these phases"),
      completion: z
        .enum(["open", "complete"])
        .optional()
        .describe(
          'Only open or only complete results: "open" is anything not marked complete, "complete" is done tasks, completed projects and phases whose every task is done (an empty phase counts as open). Tags and members have no completion, so none are returned while this is set. With an empty query it lists matching tasks.',
        ),
      priorities: z
        .array(taskPriority)
        .optional()
        .describe("Only tasks with any of these priorities; a sub-task goes by its parent's. With an empty query it lists matching tasks."),
      workspaceId: id.optional().describe("The workspace to search (list_workspaces); your current one when omitted"),
    })
    .strict(),
  readOnly: true,
  handler: async ({ db, user }, input) =>
    search(db, user, await resolveWorkspace(db, user, input.workspaceId), input.query, input.scope, (input.ownerIds ?? []).map((o) => resolveUser(user, o)), input.kinds, {
      tags: input.tagIds ?? [],
      projects: input.projectIds ?? [],
      phases: input.phaseIds ?? [],
      completion: input.completion,
      priorities: input.priorities ?? [],
    }),
});

const listTagsTool = defineTool({
  name: "list_tags",
  description: "Task tags (id, name, colour, workspaceId): each workspace's own list, and your personal Personal Board tags (workspaceId null); paged.",
  input: z
    .object({
      query: z.string().trim().max(40).optional().describe("Only tags whose name contains this"),
      ...workspaceIdInput,
      ...pageInput,
    })
    .strict(),
  readOnly: true,
  handler: async ({ db, user }, input) => {
    const q = input.query?.toLowerCase();
    const all: (Awaited<ReturnType<typeof listTags>>[number] & { workspaceId: number | null })[] = [];
    for (const ws of await workspacesFor(db, user, input.workspaceId)) {
      all.push(...(await listTags(db, { workspaceId: ws })).map((t) => ({ ...t, workspaceId: ws })));
    }
    if (input.workspaceId === undefined) all.push(...(await listTags(db, { ownerUserId: user.id })).map((t) => ({ ...t, workspaceId: null })));
    const { items, total, nextOffset } = paginate(all.filter((t) => !q || t.name.toLowerCase().includes(q)), input);
    return { tags: items, total, nextOffset };
  },
});

const listProjectTagsTool = defineTool({
  name: "list_project_tags",
  description: "Each workspace's project tags (id, name, colour, workspaceId), a separate list from task tags; paged. A project takes its colour from its primary tag.",
  input: z
    .object({
      query: z.string().trim().max(40).optional().describe("Only tags whose name contains this"),
      ...workspaceIdInput,
      ...pageInput,
    })
    .strict(),
  readOnly: true,
  handler: async ({ db, user }, input) => {
    const q = input.query?.toLowerCase();
    const all: (Awaited<ReturnType<typeof listProjectTags>>[number] & { workspaceId: number })[] = [];
    for (const ws of await workspacesFor(db, user, input.workspaceId)) {
      all.push(...(await listProjectTags(db, ws)).map((t) => ({ ...t, workspaceId: ws })));
    }
    const { items, total, nextOffset } = paginate(all.filter((t) => !q || t.name.toLowerCase().includes(q)), input);
    return { tags: items, total, nextOffset };
  },
});

const listMembersTool = defineTool({
  name: "list_project_members",
  description: "A project's members with their roles (viewer, editor, admin) and which are owners.",
  input: z.object(projectIdInput).strict(),
  readOnly: true,
  handler: async ({ db, user }, { projectId }) => ({
    members: (await listProjectMembers(db, user, projectId)).map((m) => ({ id: m.userId, name: m.displayName, email: m.email, role: m.role, isOwner: m.isOwner })),
  }),
});

const listProjectSubscribersTool = defineTool({
  name: "list_project_subscribers",
  description: "A project's subscribers and their roles (reviewer, approver, notify, cc).",
  input: z.object(projectIdInput).strict(),
  readOnly: true,
  handler: async ({ db, user }, { projectId }) => ({
    subscribers: (await listProjectSubscribers(db, user, projectId)).map((s) => ({ id: s.id, user: { id: s.userId, name: s.displayName }, role: s.role })),
  }),
});

const listTaskSubscribersTool = defineTool({
  name: "list_task_subscribers",
  description: "A task's subscribers (inherited from its project, minus exclusions, plus its own overrides).",
  input: z.object(taskIdInput).strict(),
  readOnly: true,
  handler: async ({ db, user }, { taskId }) => {
    const list = await listTaskSubscribers(db, user, taskId);
    const names = await loadNames(db, { users: list.overrides.map((o) => o.userId) });
    return {
      subscribers: list.effective.map((s) => ({ user: { id: s.userId, name: s.displayName }, role: s.role, inherited: s.inherited })),
      overrides: list.overrides.map((o) => ({ id: o.id, user: names.user(o.userId), role: o.role, isExcluded: o.isExcluded })),
    };
  },
});

const listNotificationsTool = defineTool({
  name: "list_notifications",
  description: "Your notifications, newest first, with the unread count; paged by cursor.",
  input: z
    .object({
      unreadOnly: z.boolean().default(false).describe("Only unread notifications"),
      limit: z.number().int().min(1).max(100).default(50).describe("Notifications per page (default 50, at most 100)"),
      before: id.optional().describe("A previous page's nextBefore, for older notifications"),
    })
    .strict(),
  readOnly: true,
  handler: async ({ db, user }, input) => listNotifications(db, user, { unreadOnly: input.unreadOnly, limit: input.limit, before: input.before }),
});

const listArchived = defineTool({
  name: "list_archived",
  description:
    "The Archived page: archived projects, phases (each with the tasks archived along with it, which aren't listed on their own) and tasks you can see, newest first; paged. archive_project, archive_phase and archive_task restore them.",
  input: z
    .object({ kind: z.enum(["all", "projects", "phases", "tasks"]).default("all").describe("Which list to return"), ...workspaceIdInput, ...pageInput })
    .strict(),
  readOnly: true,
  handler: async ({ db, user }, input) => {
    // Every workspace's archive (each also lists your Personal Board's archived columns and tasks, so they are merged once).
    const archive: Awaited<ReturnType<typeof listArchive>> = { projects: [], phases: [], tasks: [] };
    const seenTasks = new Set<number>();
    const seenPhases = new Set<number>();
    const workspaces = await workspacesFor(db, user, input.workspaceId);
    for (const ws of workspaces.length > 0 ? workspaces : [null]) {
      const one = await listArchive(db, user, ws);
      archive.projects.push(...one.projects);
      for (const p of one.phases) {
        if (seenPhases.has(p.id)) continue;
        seenPhases.add(p.id);
        archive.phases.push(p);
      }
      for (const t of one.tasks) {
        if (seenTasks.has(t.id)) continue;
        seenTasks.add(t.id);
        archive.tasks.push(t);
      }
    }
    // Permanent delete isn't available through MCP, so `canDelete` is left out.
    const projects = archive.projects.map(({ canManage, ...p }) => ({ ...p, canRestore: canManage }));
    const phases = archive.phases.map(({ canDelete: _canDelete, ...p }) => p);
    const tasks = archive.tasks.map(({ canDelete: _canDelete, ...t }) => t);
    const wants = (kind: "projects" | "phases" | "tasks") => input.kind === "all" || input.kind === kind;
    return {
      ...(wants("projects") ? { projects: paginate(projects, input) } : {}),
      ...(wants("phases") ? { phases: paginate(phases, input) } : {}),
      ...(wants("tasks") ? { tasks: paginate(tasks, input) } : {}),
    };
  },
});

const getTaskActivity = defineTool({
  name: "get_task_activity",
  description: "A task's activity log (its changes and its sub-tasks'), newest first, with undone state and source; paged.",
  input: z.object({ ...taskIdInput, ...activityInput }).strict(),
  readOnly: true,
  handler: async ({ db, user }, input) =>
    shapeActivity(await taskActivity(db, user, input.taskId, { before: input.before === undefined ? undefined : Number(input.before), since: input.since, until: input.until }), "task"),
});

const getProjectActivity = defineTool({
  name: "get_project_activity",
  description: "A project's activity log, newest first, optionally including its tasks' changes, with undone state and source; paged.",
  input: z.object({ ...projectIdInput, includeTasks: z.boolean().default(false).describe("Include each task's own changes (Include tasks)"), ...activityInput }).strict(),
  readOnly: true,
  handler: async ({ db, user }, input) =>
    shapeActivity(
      await projectActivity(db, user, input.projectId, {
        includeTasks: input.includeTasks,
        before: input.before === undefined ? undefined : Number(input.before),
        since: input.since,
        until: input.until,
      }),
      "project",
    ),
});

export const readTools: readonly Tool[] = [
  whoami,
  listWorkspacesTool,
  listProjectsTool,
  getProject,
  listPhasesTool,
  listTasksTool,
  getTaskTool,
  getMyBoard,
  getTeamBoardTool,
  getBacklogTool,
  listPinned,
  listSchedule,
  searchTool,
  listTagsTool,
  listProjectTagsTool,
  listMembersTool,
  listProjectSubscribersTool,
  listTaskSubscribersTool,
  listNotificationsTool,
  listArchived,
  getTaskActivity,
  getProjectActivity,
];
