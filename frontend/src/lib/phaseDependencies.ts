/*
 * Pure logic for phase dependencies in the focus view: which phases can
 * be added as a predecessor, the predecessor/successor chips of a phase, and a client-side
 * preview of what adding a dependency would shift (the API applies it directly, without a
 * preview endpoint, so the confirmation is computed here with the shared scheduler, the same
 * engine the server runs).
 */
import {
  isPhaseComplete,
  shiftDependentPhases,
  wouldCreateCycle,
  type PhaseDependencyDTO,
  type PhaseDTO,
  type PhaseShiftResult,
  type SchedulablePhase,
  type TaskDTO,
  type WorkingCalendar,
} from "@powerscape/shared";

type PhaseLike = Pick<PhaseDTO, "id" | "name" | "orderIndex" | "progress"> & { startDate?: string | null };

/**
 * A roadmap phase without dates yet. It has no end, so no phase can wait on it until it is
 * scheduled; it may itself wait on a scheduled phase.
 */
export const isUnscheduled = (p: { startDate?: string | null }) => p.startDate === null;

export const UNSCHEDULED_LINK_REASON = "it isn't scheduled yet";
type Dep = Pick<PhaseDependencyDTO, "id" | "sourcePhaseId" | "targetPhaseId">;

const byOrder = (a: Pick<PhaseDTO, "orderIndex" | "id">, b: Pick<PhaseDTO, "orderIndex" | "id">) =>
  a.orderIndex - b.orderIndex || a.id - b.id;

export interface PredecessorOption<P extends PhaseLike = PhaseLike> {
  phase: P;
  /** Set when choosing this phase can't work; the option is shown disabled with this reason. */
  disabledReason: string | null;
}

/**
 * Phases that `phaseId` could depend on, in phase order: every other phase of the project that
 * isn't already a predecessor. Unscheduled phases, and phases downstream of it (linking them would
 * create a loop, which the API rejects too), are listed but disabled.
 */
export function predecessorOptions<P extends PhaseLike>(
  phaseId: number,
  phases: readonly P[],
  dependencies: readonly Dep[],
): PredecessorOption<P>[] {
  const existing = new Set(dependencies.filter((d) => d.targetPhaseId === phaseId).map((d) => d.sourcePhaseId));
  const edges = dependencies.map((d) => ({ sourceProjectId: d.sourcePhaseId, targetProjectId: d.targetPhaseId }));
  return [...phases]
    .filter((p) => p.id !== phaseId && !existing.has(p.id))
    .sort(byOrder)
    .map((phase) => ({
      phase,
      disabledReason: isUnscheduled(phase)
        ? UNSCHEDULED_LINK_REASON
        : wouldCreateCycle(edges, phase.id, phaseId)
          ? "it already depends on this phase"
          : null,
    }));
}

export interface DependencyChip<P extends PhaseLike = PhaseLike> {
  dependencyId: number;
  phase: P;
  complete: boolean;
}

export interface PhaseLinks<P extends PhaseLike = PhaseLike> {
  /** Phases this one waits for: incomplete ones first (they are what blocks it), then phase order. */
  predecessors: DependencyChip<P>[];
  /** Phases waiting for this one, in phase order. */
  successors: DependencyChip<P>[];
}

export function phaseLinks<P extends PhaseLike>(phaseId: number, phases: readonly P[], dependencies: readonly Dep[]): PhaseLinks<P> {
  const byId = new Map(phases.map((p) => [p.id, p]));
  const chip = (dependencyId: number, id: number): DependencyChip<P> | null => {
    const phase = byId.get(id);
    return phase ? { dependencyId, phase, complete: isPhaseComplete(phase.progress) } : null;
  };
  const predecessors = dependencies
    .filter((d) => d.targetPhaseId === phaseId)
    .map((d) => chip(d.id, d.sourcePhaseId))
    .filter((c): c is DependencyChip<P> => c !== null)
    .sort((a, b) => Number(a.complete) - Number(b.complete) || byOrder(a.phase, b.phase));
  const successors = dependencies
    .filter((d) => d.sourcePhaseId === phaseId)
    .map((d) => chip(d.id, d.targetPhaseId))
    .filter((c): c is DependencyChip<P> => c !== null)
    .sort((a, b) => byOrder(a.phase, b.phase));
  return { predecessors, successors };
}

/**
 * What adding `predecessorId -> successorId` would shift: the successor (and everything after
 * it) is pushed to start after the predecessor ends, carrying its tasks' reminders by working days. Mirrors
 * the server, which shifts downstream of the predecessor once the link exists.
 */
export function previewDependencyAdd(
  successorId: number,
  predecessorId: number,
  phases: readonly SchedulablePhase[],
  tasks: readonly Pick<TaskDTO, "id" | "phaseId" | "reminderAt">[],
  dependencies: readonly Pick<PhaseDependencyDTO, "sourcePhaseId" | "targetPhaseId">[],
  cal: WorkingCalendar,
): PhaseShiftResult {
  // Links to an unscheduled phase move nothing until it has dates, as on the server.
  const dated = new Set(phases.map((p) => p.id));
  const deps = [...dependencies, { sourcePhaseId: predecessorId, targetPhaseId: successorId }].filter(
    (d) => dated.has(d.sourcePhaseId) && dated.has(d.targetPhaseId),
  );
  return shiftDependentPhases([predecessorId], phases, tasks, deps, cal);
}

/**
 * Where a chain dragged from `sourceId` can land: every phase mapped to null when dropping
 * on it would make it depend on the source, or to the reason it can't (the phase itself, an
 * existing link, or a loop), in the picker's wording. An unscheduled phase can take the drop; an
 * unscheduled source can't hold any phase up.
 */
export function chainTargets(
  sourceId: number,
  phases: readonly (Pick<PhaseDTO, "id" | "name"> & { startDate?: string | null })[],
  dependencies: readonly Dep[],
): Map<number, string | null> {
  const source = phases.find((p) => p.id === sourceId);
  const linked = new Set(dependencies.filter((d) => d.sourcePhaseId === sourceId).map((d) => d.targetPhaseId));
  const edges = dependencies.map((d) => ({ sourceProjectId: d.sourcePhaseId, targetProjectId: d.targetPhaseId }));
  const name = source?.name ?? "that phase";
  return new Map(
    phases.map((p) => [
      p.id,
      p.id === sourceId
        ? "the chain starts here"
        : source && isUnscheduled(source)
          ? UNSCHEDULED_LINK_REASON
          : linked.has(p.id)
            ? `already depends on ${name}`
            : wouldCreateCycle(edges, sourceId, p.id)
              ? `${name} already depends on this phase`
              : null,
    ]),
  );
}
