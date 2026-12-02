import type { ProjectRole } from "./types.js";
import type { TaskStatus } from "./phases.js";

/** An archived project on the Archived page. */
export interface ArchivedProjectDTO {
  id: number;
  name: string;
  /** The project's primary tag colour, or null when untagged. */
  color: string | null;
  /** When the project was last changed, which is when it was archived. */
  archivedAt: string;
  taskCount: number;
  myRole: ProjectRole;
  /** Restore: project admins (and so workspace and system admins). */
  canManage: boolean;
  /** Delete permanently: workspace admins and the Global Admin only. */
  canDelete: boolean;
}

/** An archived top-level task (its sub-tasks go with it). */
export interface ArchivedTaskDTO {
  id: number;
  title: string;
  status: TaskStatus;
  projectId: number;
  projectName: string;
  phaseName: string;
  isPersonal: boolean;
  isBacklog: boolean;
  ownerName: string | null;
  subtaskCount: number;
  /** The task it was a sub-task of, when it was archived on its own; null for a top-level task. */
  parentTitle: string | null;
  archivedAt: string;
  /** Delete permanently: workspace admins and the Global Admin; the owner on the Personal Board. */
  canDelete: boolean;
  /**
   * Its phase is archived too (the task was archived on its own before the phase was): it can't be
   * restored until the phase is.
   */
  phaseArchived: boolean;
}

/**
 * An archived phase, with the tasks and sub-tasks archived along with it (which are not listed on
 * their own). Restoring it puts it back in its place with those tasks as they were.
 */
export interface ArchivedPhaseDTO {
  id: number;
  name: string;
  projectId: number;
  projectName: string;
  /** A roadmap project's phase, a Personal Board column or a Team Board column. */
  place: "roadmap" | "board" | "team-board";
  /** Its dates, kept while archived; null when unscheduled (and on the Personal Board). */
  startDate: string | null;
  endDate: string | null;
  /** Top-level tasks archived with it. */
  taskCount: number;
  archivedAt: string;
  /** Restore: anyone who can edit the project, as for deleting a phase. */
  canRestore: boolean;
  /** Delete permanently: workspace admins and the Global Admin; the owner on the Personal Board. */
  canDelete: boolean;
}

export interface ArchiveDTO {
  projects: ArchivedProjectDTO[];
  phases: ArchivedPhaseDTO[];
  tasks: ArchivedTaskDTO[];
}
