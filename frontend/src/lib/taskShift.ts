/*
 * Client-side preview of what placing a task (creating it, moving it to another phase, or
 * changing its dates) does to the phase schedule (PROJECT_PLAN.md §2.4): the ends of the phases
 * it leaves and joins are re-derived from their tasks, then dependents are pushed later with the
 * shared scheduler. It mirrors the server's write (taskService: touched = source and target
 * phase, shifted from both, in that order), for the actions that have no preview endpoint.
 */
import {
  derivePhaseEnd,
  shiftDependentPhases,
  type ISODate,
  type PhaseDependencyDTO,
  type PhaseDTO,
  type TaskDTO,
  type WorkingCalendar,
} from "@powerscape/shared";
import type { ShiftPreview } from "./shiftConfirm";

export interface TaskPlacement {
  /** The task being moved or re-dated; null for a new task. */
  taskId: number | null;
  phaseId: number;
  startDate: ISODate;
  dueDate: ISODate;
}

type Schedule = {
  phases: readonly Pick<PhaseDTO, "id" | "startDate" | "endDate">[];
  tasks: readonly (Pick<TaskDTO, "id" | "phaseId" | "startDate" | "dueDate"> & { parentId?: number | null })[];
  dependencies: readonly Pick<PhaseDependencyDTO, "sourcePhaseId" | "targetPhaseId">[];
};

const NEW_TASK_ID = -1;

export function previewTaskPlacement(schedule: Schedule, placement: TaskPlacement, cal: WorkingCalendar): Required<ShiftPreview> {
  const before = placement.taskId === null ? undefined : schedule.tasks.find((t) => t.id === placement.taskId);
  const placed = {
    id: placement.taskId ?? NEW_TASK_ID,
    phaseId: placement.phaseId,
    startDate: placement.startDate,
    dueDate: placement.dueDate,
  };
  // A task's sub-tasks move to its new phase with it.
  const tasks = before
    ? schedule.tasks.map((t) => (t.id === before.id ? placed : t.parentId === before.id ? { ...t, phaseId: placement.phaseId } : t))
    : [...schedule.tasks, placed];

  // Source first, then target, like the server.
  const touched = [...new Set([...(before ? [before.phaseId] : []), placement.phaseId])];
  const phases = schedule.phases.map((p) =>
    touched.includes(p.id)
      ? { id: p.id, startDate: p.startDate, endDate: derivePhaseEnd(tasks.filter((t) => t.phaseId === p.id).map((t) => t.dueDate)) }
      : { id: p.id, startDate: p.startDate, endDate: p.endDate },
  );
  const shift = shiftDependentPhases(
    touched.filter((id) => phases.some((p) => p.id === id)),
    phases,
    tasks,
    schedule.dependencies,
    cal,
  );
  const moved = new Map(shift.phaseChanges.map((c) => [c.phaseId, c]));
  // "From" is what the user sees now, not the re-derived end the shift started from.
  const original = new Map(schedule.phases.map((p) => [p.id, p]));
  return {
    phaseChanges: shift.phaseChanges.map((c) => {
      const p = original.get(c.phaseId);
      return p ? { ...c, oldStart: p.startDate, oldEnd: p.endDate } : c;
    }),
    // The touched phases as they'd be afterwards (a touched phase may also be pushed by the other).
    phases: phases
      .filter((p) => touched.includes(p.id))
      .map((p) => {
        const c = moved.get(p.id);
        return c ? { id: p.id, startDate: c.newStart, endDate: c.newEnd } : p;
      }),
  };
}
