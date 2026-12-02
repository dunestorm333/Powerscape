import type { PhaseDependencyDTO, PhaseDTO, TaskCreateInput, TaskDTO, TaskPriority, TaskStatus } from "@powerscape/shared";
import { createContext, useContext, type RefObject } from "react";
import type { SheetGuard } from "./UnsavedChanges";
import type { ShiftOutcome } from "../../hooks/usePhaseShift";
import type { KanbanFilterState } from "../../lib/kanbanFilters";
import type { OwnerOption } from "../../lib/phaseCanvas";
import type { PhaseLayout } from "../../lib/phaseLayout";

/** Where the task sheet opens: at a comment (its id) or at the description. */
export type SheetTarget = number | "description";

/** The sheet search params for a target: `?comment=` or `?section=description`, nothing when absent. */
export function sheetSearch(at: SheetTarget | undefined): { comment?: number; section?: "description" } {
  return { comment: typeof at === "number" ? at : undefined, section: at === "description" ? "description" : undefined };
}

/**
 * Puts a canvas's task panel under outside control instead of the URL: the sidebar's Pinned fly-in,
 * which shows one task over whatever page is open and leaves that page and its URL alone. The
 * canvas then draws only the panel (and its dialogs), not the board.
 */
export interface FlyoutControl {
  taskId: number;
  /** Shows another task of the same board in the panel (a sub-task, a parent, a linked task). */
  show: (taskId: number) => void;
  close: () => void;
  /** Leaves for the task's own page, where it opens in the usual panel beside its board. */
  goTo: () => void;
  /**
   * Set by the open panel: holds back a change of task or closing while it has unsaved edits. The
   * docked panel's guard catches navigations instead, which the fly-in doesn't make.
   */
  guard: RefObject<SheetGuard>;
}

/** What is being dragged on the phase canvas (HTML5 drag and drop). */
export type DragItem =
  | { kind: "task"; taskId: number; phaseId: number }
  /** A sub-task row: reordered in its list, moved to another task's list, or dropped on a phase to become a task. */
  | { kind: "subtask"; taskId: number; parentId: number; phaseId: number }
  | { kind: "phase"; phaseId: number }
  /** A tag or member chip from the filter bar, dropped on a task to add the tag or make that member the owner. */
  | { kind: "assign"; what: "tag" | "member"; id: number }
  /** A priority chip from the filter bar, dropped on a top-level task to give it that priority. */
  | { kind: "assign"; what: "priority"; priority: TaskPriority };

/** Where the dragged item would land: a task slot in a phase, or a phase slot in the order. */
export type DropTarget = { kind: "task"; phaseId: number; index: number } | { kind: "phase"; index: number } | null;

/** A chain being dragged from a phase's handle: where it started and what it's over. */
export interface ChainDragState {
  sourceId: number;
  /** The phase column under the pointer, or a task as its negated id, if any. */
  overId: number | null;
}

/** Shared state and actions of one phase canvas, so lanes and rows don't need prop chains. */
export interface CanvasApi {
  canEdit: boolean;
  /** May post comments: editors and above (viewers only read them). Unlike `canEdit`, true on mobile too. */
  canComment: boolean;
  /** May add or remove phase dependencies: they shift dates, so only those who reschedule (project admins and above). */
  canLinkPhases: boolean;
  /** The canvas shows the user's personal board: no phase dependencies, dates ruler or project inspector. */
  personal: boolean;
  /** The canvas shows the workspace's Unscheduled board: like the personal board, no dependencies, ruler or inspector, and no subscribers. */
  teamBoard: boolean;
  /** The canvas shows the workspace's backlog: no phases, dates or project inspector. */
  backlog: boolean;
  /**
   * The colour tinting each card's header band, so a board reads as one thing: the project's colour
   * on the roadmap's canvas, the signed-in user's profile accent colour on their personal board.
   * Null on the backlog, where tasks come from many projects.
   */
  projectColor: string | null;
  /** Phases as rows with their cards left to right, or as columns with stacked cards. */
  layout: PhaseLayout;
  /** How many of a phase's tasks the filters hide. */
  hiddenCount: (phaseId: number) => number;
  /** Phases in order. */
  phases: PhaseDTO[];
  /** Every task of the project. */
  tasks: TaskDTO[];
  /** Finish -> start links between this project's phases. */
  dependencies: PhaseDependencyDTO[];
  owners: OwnerOption[];
  defaultOwnerId: number;
  ownerName: (id: number | null) => string;
  drag: DragItem | null;
  setDrag: (drag: DragItem | null) => void;
  drop: DropTarget;
  setDrop: (drop: DropTarget) => void;
  findTask: (id: number) => TaskDTO | undefined;
  /** Ticks a task (done <-> To do). */
  tick: (task: TaskDTO) => void;
  /** Sets a task's status (the card's stepped slider). */
  setStatus: (task: TaskDTO, status: TaskStatus) => void;
  /**
   * Renames a task or sub-task in place (the card's Rename item). `title` is already trimmed and
   * non-blank; an unchanged title is not sent.
   */
  renameTask: (task: TaskDTO, title: string) => void;
  /** Sets or clears a top-level task's priority (the card's dropdown, or a priority chip dropped on it). */
  setPriority: (task: TaskDTO, priority: TaskPriority | null) => void;
  /** Moves a task to `index` among the other cards on screen in `phaseId`. */
  moveTask: (task: TaskDTO, phaseId: number, index: number) => void;
  /**
   * Moves a sub-task to `index` among its parent's other sub-tasks (the API's `orderIndex`); it
   * never leaves its parent. One undoable step with no toast; a linked task's mirrors follow.
   */
  moveSubtask: (task: TaskDTO, index: number) => void;
  /** Where the task's card sits among the cards shown in its phase (index -1 when filtered out), for Move up / Move down. */
  cardPosition: (task: TaskDTO) => { index: number; count: number };
  /** Pins/unpins a task; pinning also makes the signed-in user its owner. */
  setPinned: (task: TaskDTO, pinned: boolean) => void;
  /** Opens the owner picker to hand the task to someone else; `linked` applies to both sections of a card. */
  delegate: (task: TaskDTO, opts?: { linked?: boolean }) => void;
  /** Opens the "Move to the backlog?" confirmation for a task. */
  moveToBacklog: (task: TaskDTO) => void;
  /** Deletes the task after a confirmation naming its sub-tasks (Eliminate; `confirm: false` skips the prompt), with an Undo toast. */
  eliminate: (task: TaskDTO, opts?: { onDeleted?: () => void; confirm?: boolean }) => void;
  /** Archives a top-level task (and its sub-tasks) off the board, with an Undo toast; the Archived page restores it. */
  archive: (task: TaskDTO, opts?: { onArchived?: () => void }) => void;
  /** Opens the "Move to your board?" confirmation for a task. */
  moveToBoard: (task: TaskDTO) => void;
  /** Moves a task (with its sub-tasks) onto the workspace's Unscheduled board, with an Undo toast. */
  moveToTeamBoard: (task: TaskDTO) => void;
  /** Opens the "Move to roadmap" dialog for a task of a board or the backlog. */
  moveToRoadmap: (task: TaskDTO) => void;
  /** Duplicates a task with its sub-tasks, placed after it; shows an Undo toast. */
  duplicateTask: (task: TaskDTO) => void;
  /**
   * Promotes a sub-task to a top-level task, placed after its parent, or at `place` when it is
   * dropped on a phase (`index` counts the cards on screen, like `moveTask`); shows an Undo toast.
   */
  promoteTask: (task: TaskDTO, place?: { phaseId: number; index: number }) => void;
  /**
   * Makes a task a sub-task of `parent` at `index` of its sub-tasks (the end when omitted), or moves
   * a sub-task to `parent`'s list. Confirms first when a top-level task would lose something (its
   * sub-tasks, an in-between status, its reminder or pin); shows an Undo toast.
   */
  nestTask: (task: TaskDTO, parent: TaskDTO, index?: number) => void;
  /** Opens the "Make sub-task of…" picker for a task (or "Move to another task…" for a sub-task). */
  pickParent: (task: TaskDTO) => void;
  /** Opens the linking menu: pick another top-level task on the board to share this task's sub-task list with. */
  linkSubtasks: (task: TaskDTO) => void;
  /** Unlinks the task from its partner (each keeps its own copy of the sub-tasks); shows an Undo toast. */
  unlinkSubtasks: (task: TaskDTO) => void;
  /** Parent tasks whose sub-task list is folded away. */
  collapsedSubtasks: ReadonlySet<number>;
  /** Folds or unfolds one task's sub-tasks. */
  toggleSubtasks: (taskId: number) => void;
  /** Whether every card shows its whole description, with its sub-tasks unfolded (board-wide). */
  descriptionsOpen: boolean;
  /** Expands or collapses the whole board: every description and its sub-tasks at once. */
  toggleDescriptions: () => void;
  /** Gives a task a tag (kept alongside its others) or a new owner, as when a filter chip is dropped on it. */
  assign: (task: TaskDTO, what: "tag" | "member", id: number) => void;
  /** Removes one tag from a task, keeping its others. */
  removeTag: (task: TaskDTO, tagId: number) => void;
  /** The task whose detail sheet is open, highlighted wherever it appears. */
  selectedTaskId: number | null;
  /**
   * Opens the task detail sheet. `at` opens it at a part and highlights it: a comment id (the
   * `?comment=` deep link) or "description" (`?section=description`).
   */
  openTask: (task: TaskDTO, at?: SheetTarget) => void;
  /** Deletes after a confirmation, unless `confirmed`; `onFailed` runs if it could not be deleted. */
  deleteTask: (task: TaskDTO, opts?: { confirmed?: boolean; onFailed?: () => void; onDeleted?: () => void }) => void;
  /** Resolves "cancelled" when the user backs out of the shift confirmation. */
  createTask: (input: TaskCreateInput, atStart?: boolean) => Promise<ShiftOutcome>;
  renamePhase: (phase: PhaseDTO, name: string) => void;
  /** Opens the project's Schedule dialog, where every phase's dates are set, on this phase. */
  openSchedule: (phaseId: number) => void;
  /** The Kanban filters, and whether the view's chains are hidden. */
  filters: KanbanFilterState;
  /**
   * Moves a phase to `index` in the order. On Unscheduled a drop also says which group it landed
   * in: the project of the column it was dropped on, or null for the phases with no project.
   */
  placePhase: (phaseId: number, index: number, group?: number | null) => void;
  deletePhase: (phase: PhaseDTO) => void;
  /** Asks to archive a phase with all its tasks (restored from the Archived page). */
  archivePhase: (phase: PhaseDTO) => void;
  /** Unscheduled: opens a project's phase in that project's focus view, where it is scheduled. */
  openInProject: (phase: PhaseDTO) => void;
  /** Unscheduled: asks which project to link one of the board's own phases to. */
  linkPhase: (phase: PhaseDTO) => void;
  /** Unscheduled: takes a project's phase back to the board, with no project. */
  unlinkPhase: (phase: PhaseDTO) => void;
  /** Adds `predecessor` as a phase `phase` depends on, confirming any shifts first. */
  addDependency: (phase: PhaseDTO, predecessor: PhaseDTO) => Promise<ShiftOutcome>;
  removeDependency: (phase: PhaseDTO, dependencyId: number, other: PhaseDTO) => void;
  /** Scrolls a phase's column into view and moves focus to it. */
  focusPhase: (phaseId: number) => void;
  /** Ends any drag, clearing the drop indicator. */
  endDrag: () => void;
  /** The chain being dragged from a phase handle, if any. */
  chain: ChainDragState | null;
  /** Starts dragging a chain from a phase's handle, at the pointer's position on screen. */
  startChain: (phaseId: number, pointer: { x: number; y: number }) => void;
  /** While a chain is dragged: each phase it can't link to, with the reason (null when it can). */
  chainTargets: Map<number, string | null> | null;
  /** The horizontally scrolling canvas, for auto-scroll while dragging a chain. */
  scroller: () => HTMLElement | null;
}

export const CanvasContext = createContext<CanvasApi | null>(null);

export function useCanvas(): CanvasApi {
  const api = useContext(CanvasContext);
  if (!api) throw new Error("useCanvas must be used inside a PhaseCanvas");
  return api;
}

export const TASK_DRAG_TYPE = "application/x-powerscape-task";
/** A sub-task row being dragged (its list, another card's sub-tasks, or a phase). */
export const SUBTASK_DRAG_TYPE = "application/x-powerscape-subtask";
export const PHASE_DRAG_TYPE = "application/x-powerscape-phase";
export const ASSIGN_DRAG_TYPE = "application/x-powerscape-assign";
