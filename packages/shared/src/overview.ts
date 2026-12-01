import type { TaskPriority, TaskStatus } from "./phases.js";
import type { LocalDateTime } from "./calendar.js";

/** One user's workload across the projects the viewer can see. */
export interface TeamOverviewUserDTO {
  userId: number;
  displayName: string;
  openTasks: number;
  doneTasks: number;
  overdueTasks: number;
  /** Open tasks per project, largest first. */
  openByProject: { projectId: number; projectName: string; color: string | null; openTasks: number }[];
}

export interface TeamOverviewDTO {
  users: TeamOverviewUserDTO[];
}

export interface SearchTaskHit {
  id: number;
  title: string;
  status: TaskStatus;
  /** Low, Medium or High, or null for none (always null for sub-tasks). */
  priority: TaskPriority | null;
  /** The task's reminder in the workspace time zone, or null. */
  reminderAt: LocalDateTime | null;
  projectId: number;
  projectName: string;
  phaseId: number;
  phaseName: string;
  /** On the signed-in user's personal board (project/phase are the hidden personal ones). */
  isPersonal: boolean;
  /** In the workspace's backlog (project/phase are the hidden backlog ones). */
  isBacklog: boolean;
  /** On the workspace's Unscheduled board (project/phase are the hidden Unscheduled ones). */
  isTeamBoard: boolean;
}

/** The task a "#<id>" search names: a task hit plus the workspace it lives in (null on the user's own board). */
export interface SearchIdHit extends SearchTaskHit {
  workspaceId: number | null;
}

/**
 * The task id a search names when the query is "#" and a number ("#116", "# 116"), or null for
 * any other query. Only a leading "#" counts, so a plain number is searched for as text.
 */
export function taskIdQuery(query: string): number | null {
  const m = /^#\s*(\d{1,10})$/.exec(query.trim());
  if (!m) return null;
  const id = Number(m[1]);
  return id > 0 && id <= 2 ** 31 - 1 ? id : null;
}

/** The backlog view: the one hidden project's phase and every task in it. */
export interface BacklogDTO {
  projectId: number;
  phase: import("./types.js").PhaseDTO;
  tasks: import("./types.js").TaskDTO[];
}

export interface SearchProjectHit {
  id: number;
  name: string;
  color: string | null;
  status: string;
}

export interface SearchPhaseHit {
  id: number;
  name: string;
  projectId: number;
  projectName: string;
}

export interface SearchTagHit {
  id: number;
  name: string;
  color: string;
}

export interface SearchMemberHit {
  id: number;
  displayName: string;
}

/** The kinds of result a search returns; a search can be limited to some of them. */
export type SearchKind = "tasks" | "members" | "tags" | "projects" | "phases";

/**
 * Narrows a search by completion: "open" is anything not marked complete, "complete" only what is
 * (tasks done, projects completed, phases whose every task is done). Tags and members have no
 * completion, so they are left out while either is set.
 */
export type SearchCompletion = "open" | "complete";

/** Where a search runs: everywhere, the shared roadmap, the user's own private board, the backlog, or the workspace's Unscheduled board. */
export type SearchScope = "all" | "roadmap" | "board" | "backlog" | "team-board";

/** Results of GET /api/search?q=, limited to what the signed-in user can access. */
export interface SearchResultsDTO {
  tasks: SearchTaskHit[];
  tags: SearchTagHit[];
  projects: SearchProjectHit[];
  phases: SearchPhaseHit[];
  /** Active members whose name matches; only searched on the roadmap, where tasks have owners others can see. */
  members: SearchMemberHit[];
  /**
   * For a "#<id>" query, the task with that id when the user can see it, in any of their
   * workspaces and whatever the scope or filters; null otherwise. Older servers leave it out.
   */
  taskById?: SearchIdHit | null;
}
