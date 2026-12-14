import type { LocalDateTime } from "./calendar.js";
import type { DueStatus } from "./eisenhower.js";
import type { PhaseEscalation, TaskPriority, TaskStatus } from "./phases.js";
import type { ProjectStatus } from "./types.js";

/** Whose work the Home dashboard shows: the signed-in user's own, or the whole workspace's. */
export const DASHBOARD_SCOPES = ["mine", "workspace"] as const;
export type DashboardScope = (typeof DASHBOARD_SCOPES)[number];

/** Working days ahead that the Upcoming list covers. */
export const DASHBOARD_UPCOMING_WORKING_DAYS = 10;
/** Calendar days back that the What moved feed covers. */
export const DASHBOARD_MOVED_DAYS = 7;
/** Most tasks the Needs you list returns; `needsYouTotal` counts all of them. */
export const DASHBOARD_NEEDS_YOU_LIMIT = 20;

/** The summary tiles across the top of the dashboard. */
export interface DashboardTilesDTO {
  /** Open top-level tasks in scope. */
  openTasks: number;
  overdueTasks: number;
  dueTodayTasks: number;
  /** Dated phases in scope whose escalation is behind or overdue. */
  behindPhases: number;
  overduePhases: number;
  /** Open tasks in scope waiting on an open task or a phase that is not done. */
  blockedOnTask: number;
  blockedOnPhase: number;
  /** The signed-in user's unread notifications, and how many of those are mentions. */
  unread: number;
  unreadMentions: number;
}

/** Why a task is in the Needs you list; also its group heading, in this order. */
export const NEEDS_YOU_REASONS = ["overdue", "due_today", "high_priority", "in_review"] as const;
export type NeedsYouReason = (typeof NEEDS_YOU_REASONS)[number];

/** One task in the Needs you list. */
export interface DashboardTaskDTO {
  id: number;
  title: string;
  status: TaskStatus;
  priority: TaskPriority | null;
  reminderAt: LocalDateTime | null;
  dueStatus: DueStatus;
  reason: NeedsYouReason;
  isPinned: boolean;
  ownerId: number | null;
  ownerName: string | null;
  projectId: number;
  projectName: string;
  phaseId: number;
  phaseName: string;
  /** The phase is locked behind a phase dependency chain that is not done yet. */
  phaseLocked: boolean;
  /** What the task waits on (open blocker tasks or a phase not done), or null when nothing does. */
  blockedBy: { kind: "task" | "phase"; id: number; title: string }[] | null;
  tags: { id: number; name: string; color: string }[];
}

/** One active project in Portfolio health. */
export interface DashboardProjectDTO {
  id: number;
  name: string;
  status: ProjectStatus;
  color: string | null;
  progress: { done: number; total: number; percent: number | null };
  /** The worst escalation among its dated phases. */
  escalation: PhaseEscalation;
  startDate: string | null;
  /** Planned end: the actual end date when set, otherwise the predicted one. */
  endDate: string | null;
  /** The current (first dated, not done) phase, if any. */
  currentPhase: { id: number; name: string; endDate: string | null } | null;
}

/** A phase or project starting or ending within the next DASHBOARD_UPCOMING_WORKING_DAYS. */
export interface DashboardUpcomingDTO {
  date: string;
  kind: "phase_start" | "phase_end" | "project_start" | "project_end";
  projectId: number;
  projectName: string;
  phaseId: number | null;
  phaseName: string | null;
}

/** An item in the What moved feed, newest first. */
export interface DashboardMovedDTO {
  kind: "project_delayed" | "phase_unblocked" | "project_schedule_conflict" | "phase_overdue";
  at: string;
  /** One-line summary, ready to show. */
  text: string;
  projectId: number | null;
  phaseId: number | null;
  /** Projects moved by the same change (project_delayed), including this item's own project, with the working days each moved. */
  shifted: { projectId: number; projectName: string; days: number }[];
}

/** A person in Team load (shown to workspace admins and the Global Admin only). */
export interface DashboardTeamLoadDTO {
  userId: number;
  displayName: string;
  openTasks: number;
  overdueTasks: number;
}

/** GET /api/dashboard?scope=mine|workspace&workspaceId= */
export interface DashboardDTO {
  scope: DashboardScope;
  /** The current date and minute in the workspace's time zone. */
  now: LocalDateTime;
  tiles: DashboardTilesDTO;
  needsYou: DashboardTaskDTO[];
  needsYouTotal: number;
  projects: DashboardProjectDTO[];
  upcoming: DashboardUpcomingDTO[];
  moved: DashboardMovedDTO[];
  /** Null when the viewer may not see it. */
  teamLoad: { averageOpen: number; people: DashboardTeamLoadDTO[] } | null;
}
