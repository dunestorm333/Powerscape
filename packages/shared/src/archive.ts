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
  /** Restore and delete permanently: project admins (and so system admins). */
  canManage: boolean;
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
  /** Delete permanently: project admins; anyone who can edit it on a personal board or the shared backlog. */
  canDelete: boolean;
}

export interface ArchiveDTO {
  projects: ArchivedProjectDTO[];
  tasks: ArchivedTaskDTO[];
}
