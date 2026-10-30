import type { PhaseDependencyDTO, PhaseDTO, Quadrant, TaskCreateInput, TaskDTO, TaskStatus } from "@powerscape/shared";
import { createContext, useContext } from "react";
import type { ShiftOutcome } from "../../hooks/usePhaseShift";
import type { OwnerOption } from "../../lib/phaseCanvas";

/** What is being dragged on the phase canvas (HTML5 drag and drop). */
export type DragItem = { kind: "task"; taskId: number; phaseId: number } | { kind: "phase"; phaseId: number };

/** Where the dragged item would land: a task slot in a phase, or a phase slot in the order. */
export type DropTarget = { kind: "task"; phaseId: number; index: number } | { kind: "phase"; index: number } | null;

/** A chain being dragged from a phase's handle (§3.6): where it started and what it's over. */
export interface ChainDragState {
  sourceId: number;
  /** The phase column under the pointer, if any. */
  overId: number | null;
}

/** Shared state and actions of one phase canvas, so lanes and rows don't need prop chains. */
export interface CanvasApi {
  canEdit: boolean;
  /** The canvas shows the user's personal board: no phase dependencies, dates ruler or project inspector. */
  personal: boolean;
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
  ownerName: (id: number) => string;
  drag: DragItem | null;
  setDrag: (drag: DragItem | null) => void;
  drop: DropTarget;
  setDrop: (drop: DropTarget) => void;
  findTask: (id: number) => TaskDTO | undefined;
  /**
   * Ticks a task. `cardId` is the card a shared sub-task is shown under: its status is per card
   * (linked cards), so only that card's entry changes.
   */
  tick: (task: TaskDTO, cardId?: number) => void;
  /** Sets a task's status (the card's stepped slider); `cardId` as for `tick`. */
  setStatus: (task: TaskDTO, status: TaskStatus, cardId?: number) => void;
  /** Moves a task to `index` among the other tasks of `phaseId`. */
  moveTask: (task: TaskDTO, phaseId: number, index: number) => void;
  reclassify: (task: TaskDTO, quadrant: Quadrant) => void;
  /** Opens the "Move to your board?" confirmation for a task. */
  moveToBoard: (task: TaskDTO) => void;
  /** Opens the "Move to roadmap" dialog for a task of the personal board. */
  moveToRoadmap: (task: TaskDTO) => void;
  /** Duplicates a task with its sub-tasks, placed after it; shows an Undo toast. */
  duplicateTask: (task: TaskDTO) => void;
  /** Opens the "Linked duplicate" dialog (pick a phase) for a top-level task. */
  linkedDuplicateTask: (task: TaskDTO) => void;
  /** Unlinks a card after a confirmation: it gets its own copies of the shared sub-tasks. */
  unlinkTask: (task: TaskDTO) => void;
  /** Opens the task detail sheet; `cardId` is the card a shared sub-task was opened from. */
  openTask: (task: TaskDTO, cardId?: number) => void;
  /** The card the open sheet's sub-task is shown under (its status there is that card's). */
  sheetCardId: number | null;
  /** Deletes after a confirmation, unless `confirmed`; `onFailed` runs if it could not be deleted. */
  deleteTask: (task: TaskDTO, opts?: { confirmed?: boolean; onFailed?: () => void }) => void;
  /** Resolves "cancelled" when the user backs out of the shift confirmation. */
  createTask: (input: TaskCreateInput) => Promise<ShiftOutcome>;
  renamePhase: (phase: PhaseDTO, name: string) => void;
  /** Moves a phase to `index` in the order. */
  placePhase: (phaseId: number, index: number) => void;
  deletePhase: (phase: PhaseDTO) => void;
  /** Adds `predecessor` as a phase `phase` depends on, confirming any shifts first. */
  addDependency: (phase: PhaseDTO, predecessor: PhaseDTO) => Promise<ShiftOutcome>;
  removeDependency: (phase: PhaseDTO, dependencyId: number, other: PhaseDTO) => void;
  /** Scrolls a phase's column into view and moves focus to it. */
  focusPhase: (phaseId: number) => void;
  /** Ends any drag, clearing the drop indicator. */
  endDrag: () => void;
  /** The chain being dragged from a phase handle, if any (§3.6). */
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
export const PHASE_DRAG_TYPE = "application/x-powerscape-phase";
