import type { LocalDateTime, ISODate } from "./calendar.js";
import type { TaskPriority, TaskStatus } from "./phases.js";
import type { ProjectRole, ProjectStatus, SubscriberRole } from "./types.js";

/**
 * Activity logs: a task's and a project's history, read from `audit_log` and turned
 * into display records by the backend (`GET /api/tasks/:id/activity`,
 * `GET /api/projects/:id/activity?includeTasks=1`). The sentences are written here, in shared, so
 * the frontend and the backend's tests agree on them.
 */

/** Entries per page; older ones come from "Show older" (`?before=<nextCursor>`). */
export const ACTIVITY_PAGE_SIZE = 30;

/** The person who made a change. A deleted user reads as "Former member" with a null id. */
export interface ActivityActorDTO {
  id: number | null;
  name: string;
  avatarUrl: string | null;
  accentColor: string | null;
}

/** A task, phase, project or user named in a sentence, by its current name where it still exists. */
export interface ActivityRef {
  id: number;
  name: string;
}

/** Where a task sits: a roadmap project's phase, the backlog, or someone's Personal Board. */
export type ActivityPlace =
  | { kind: "project"; project: ActivityRef; phase: ActivityRef }
  | { kind: "backlog"; phase: ActivityRef }
  | { kind: "personal"; owner: ActivityRef | null; phase: ActivityRef };

/** One change inside an entry. An entry (one batch, one subject) holds one or more. */
export type ActivityChange =
  // ---- Task changes ----
  | { type: "task_created"; place: ActivityPlace; parent: ActivityRef | null }
  | { type: "status"; from: TaskStatus; to: TaskStatus }
  | { type: "priority"; from: TaskPriority | null; to: TaskPriority | null }
  | { type: "owner"; from: ActivityRef | null; to: ActivityRef | null }
  /** The reminder is the task's due date. */
  | { type: "reminder"; from: LocalDateTime | null; to: LocalDateTime | null }
  | { type: "moved"; from: ActivityPlace; to: ActivityPlace }
  | { type: "reordered" }
  | { type: "tags"; added: ActivityTagRef[]; removed: ActivityTagRef[] }
  | { type: "pinned"; pinned: boolean }
  | { type: "title_edited" }
  | { type: "description_edited" }
  /** This task became a sub-task of `into`. */
  | { type: "nested"; into: ActivityRef }
  /** This sub-task became a top-level task. */
  | { type: "promoted"; from: ActivityRef }
  /** A summary line in a parent's log for a change to one of its sub-tasks. */
  | { type: "subtask"; action: SubtaskAction; subtask: ActivityRef }
  | { type: "linked"; with: ActivityRef }
  | { type: "unlinked"; with: ActivityRef | null }
  | {
      type: "task_subscriber";
      action: "added" | "changed" | "removed";
      user: ActivityRef;
      role: SubscriberRole | null;
      excluded: boolean;
    }
  | { type: "attachment"; action: "added" | "removed"; fileName: string }
  | { type: "archived" }
  | { type: "restored" }
  // ---- Project changes ----
  | { type: "project_created" }
  | { type: "project_renamed"; from: string; to: string }
  | { type: "project_described" }
  | { type: "project_tags"; added: ActivityTagRef[]; removed: ActivityTagRef[] }
  /** The tag the project takes its colour from changed; null means none (untagged). */
  | { type: "project_primary_tag"; from: ActivityTagRef | null; to: ActivityTagRef | null }
  | { type: "project_status"; from: ProjectStatus; to: ProjectStatus }
  | { type: "project_dates"; from: ActivityDates; to: ActivityDates }
  /** An auto-shift (or a dragged move) of the project; `projectsMoved` counts every project the action moved. */
  | { type: "project_shifted"; from: ActivityDates; to: ActivityDates; projectsMoved: number }
  | { type: "project_pinned"; pinned: boolean }
  | {
      type: "member";
      action: "added" | "role_changed" | "removed";
      user: ActivityRef;
      role: ProjectRole | null;
      fromRole: ProjectRole | null;
    }
  | { type: "subscriber"; action: "added" | "changed" | "removed"; user: ActivityRef; role: SubscriberRole | null }
  /** A project dependency: `other` is the predecessor (`direction: "after"`) or the successor (`"before"`). */
  | { type: "project_dependency"; action: "added" | "removed"; other: ActivityRef; direction: "after" | "before" }
  // ---- Phase events (in the project log) ----
  | { type: "phase_added"; phase: ActivityRef }
  | { type: "phase_renamed"; phase: ActivityRef; from: string; to: string }
  | { type: "phase_described"; phase: ActivityRef }
  | { type: "phase_reordered"; phase: ActivityRef }
  /** Both dates moved by the same amount (a shift). */
  | { type: "phase_moved"; phase: ActivityRef; from: ActivityDates; to: ActivityDates }
  /** The dates changed in any other way. */
  | { type: "phase_dated"; phase: ActivityRef; from: ActivityDates; to: ActivityDates }
  | { type: "phase_dependency"; action: "added" | "removed"; phase: ActivityRef; other: ActivityRef }
  | { type: "phase_unblocked"; phase: ActivityRef }
  | { type: "phase_removed"; phase: ActivityRef }
  /** The phase was archived with its tasks, or restored with them. */
  | { type: "phase_archived"; phase: ActivityRef }
  | { type: "phase_restored"; phase: ActivityRef };

export type SubtaskAction = "added" | "completed" | "reopened" | "reordered" | "nested" | "promoted" | "removed";

export interface ActivityTagRef {
  id: number;
  name: string;
  color: string;
}

export interface ActivityDates {
  start: ISODate | null;
  end: ISODate | null;
}

/**
 * Why the system changed this subject, when the entry's batch was started by an action on
 * something else ("moved by Sam's shift of *Build*"). `kind` names the action:
 * a phase or project shift, a project move, a reopened sub-task, or any other change.
 */
export interface ActivityCause {
  kind: "shift" | "move" | "reopen" | "change";
  subject: { type: "task" | "phase" | "project"; id: number; name: string };
}

export interface ActivityEntryDTO {
  /** Stable key: `${batchId}:${subject.type}:${subject.id}`. */
  id: string;
  batchId: string;
  createdAt: string;
  actor: ActivityActorDTO;
  /**
   * What the entry is about. In a task's log it is the task itself (or, for a sub-task summary,
   * still the parent: the sub-task is named in the change). In a project's log it is the project,
   * or a task when Include tasks is on (the sentence then names the task as a link).
   */
  subject: { type: "task" | "project"; id: number; name: string };
  changes: ActivityChange[];
  /** Set when the system made this change on behalf of an action on something else. */
  cause: ActivityCause | null;
  /** Set when the action was later undone (and not redone). */
  undone: { by: ActivityActorDTO; at: string } | null;
  /**
   * The name of the personal API key the change was made through (an MCP call), kept
   * after the key is revoked; null for changes made in the app.
   */
  viaKey: string | null;
}

export interface ActivityPageDTO {
  entries: ActivityEntryDTO[];
  /** Entries in the whole log (for the section header), not just this page. */
  total: number;
  /** Pass as `?before=` for the next (older) page; null on the last page. */
  nextCursor: string | null;
}
