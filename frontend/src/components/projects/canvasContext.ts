import type { PhaseDependencyDTO, PhaseDTO, Quadrant, TaskCreateInput, TaskDTO } from "@powerscape/shared";
import { createContext, useContext } from "react";
import type { ShiftOutcome } from "../../hooks/usePhaseShift";
import type { OwnerOption } from "../../lib/phaseCanvas";
import type { PredecessorOption } from "../../lib/phaseDependencies";

/** What is being dragged on the phase canvas (HTML5 drag and drop). */
export type DragItem = { kind: "task"; taskId: number; phaseId: number } | { kind: "phase"; phaseId: number };

/** Where the dragged item would land: a task slot in a phase, or a phase slot in the order. */
export type DropTarget = { kind: "task"; phaseId: number; index: number } | { kind: "phase"; index: number } | null;

/** A phase that can be the target of a chain-link dependency. */
export type ChainTarget = Pick<PhaseDTO, "id" | "name" | "orderIndex"> & {
  /** Set when this phase can't accept the link, with the reason. */
  disabledReason: string | null;
  /** True when a link to this phase is valid (not self, no cycle, no duplicate). */
  valid: boolean;
};

/** Shared state and actions of one phase canvas, so lanes and rows don't need prop chains. */
export interface CanvasApi {
  canEdit: boolean;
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
  tick: (task: TaskDTO) => void;
  /** Moves a task to `index` among the other tasks of `phaseId`. */
  moveTask: (task: TaskDTO, phaseId: number, index: number) => void;
  reclassify: (task: TaskDTO, quadrant: Quadrant) => void;
  /** Opens the task detail sheet. */
  openTask: (task: TaskDTO) => void;
  deleteTask: (task: TaskDTO) => void;
  /** Resolves "cancelled" when the user backs out of the shift confirmation. */
  createTask: (input: TaskCreateInput) => Promise<ShiftOutcome>;
  renamePhase: (phase: PhaseDTO, name: string) => void;
  /** Moves a phase to `index` in the order. */
  placePhase: (phaseId: number, index: number) => void;
  deletePhase: (phase: PhaseDTO) => void;
  /** Adds `predecessor` as a phase `phase` depends on, confirming any shifts first. */
  addDependency: (phase: PhaseDTO, predecessor: PhaseDTO) => void;
  removeDependency: (phase: PhaseDTO, dependencyId: number, other: PhaseDTO) => void;
  /** Scrolls a phase's column into view and moves focus to it. */
  focusPhase: (phaseId: number) => void;
  /** Ends any drag, clearing the drop indicator. */
  endDrag: () => void;

  /** ---- Chain-link dependency dragging ---- */
  /** When a chain is being dragged: { sourcePhaseId, pointerX, pointerY }. */
  chainSource: { phaseId: number; pointerX: number; pointerY: number } | null;
  setChainSource: (source: { phaseId: number; pointerX: number; pointerY: number } | null) => void;
  /** The phase that the chain currently hovers over (or null). */
  chainTarget: ChainTarget | null;
  setChainTarget: (target: ChainTarget | null) => void;
  /** The phase whose column the chain handle is anchored to (ref target). */
  chainHandleRef: (phaseId: number, el: HTMLButtonElement | null) => void;
}

/**
 * Context for chain-link dragging: the source phase ID and pointer coordinates.
 * Used by the ChainDrag component to render the animated chain.
 */
export interface ChainContextValue {
  source: { phaseId: number; pointerX: number; pointerY: number } | null;
  target: ChainTarget | null;
  canEdit: boolean;
  /** When true, the chain is straight with no sag/sway/tighten/retract animations. */
  reducedMotion: boolean | null;
  /** Current pointer position for chain rendering. */
  pointerX: number;
  pointerY: number;
}

export const CanvasContext = createContext<CanvasApi | null>(null);
export const ChainContext = createContext<ChainContextValue | null>(null);

export function useCanvas(): CanvasApi {
  const api = useContext(CanvasContext);
  if (!api) throw new Error("useCanvas must be used inside a PhaseCanvas");
  return api;
}

export function useChainContext(): ChainContextValue {
  const ctx = useContext(ChainContext);
  if (!ctx) throw new Error("useChainContext must be used inside a ChainContext.Provider");
  return ctx;
}

export const TASK_DRAG_TYPE = "application/x-powerscape-task";
export const PHASE_DRAG_TYPE = "application/x-powerscape-phase";