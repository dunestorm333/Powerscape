import { moveRange, previewMove, type DependencyDTO, type ISODate, type ProjectListItemDTO, type ShiftResult } from "@powerscape/shared";
import { useMemo } from "react";
import type { useMoveProject } from "../../hooks/useMoveProject";
import { edgeRange, type BarEdge } from "../../lib/edgeMove";
import { scheduleStatus, type ScheduleStatus } from "../../lib/timelineProgress";
import type { useWorkingCalendar } from "../../queries/useWorkspaceSettings";

/** A bar being dragged: the whole bar, or one edge of it. */
export interface DragState {
  projectId: number;
  originX: number;
  deltaDays: number;
  moved: boolean;
  /** Set when the drag moves one edge (its start or end date) rather than the whole bar. */
  edge?: BarEdge;
}

export interface DisplayDates {
  start: ISODate;
  end: ISODate;
  shifted: boolean;
}

const NOT_BEHIND: ScheduleStatus = { behind: false, elapsed: null, reason: null };

/**
 * Where each project's bar is drawn: its own dates, or, while a bar is dragged or a move waits to
 * be confirmed, the dates the shift preview gives it (with the projects it would conflict with).
 * Also how far behind schedule each project is.
 */
export function useSchedulePreview({
  allProjects,
  dependencies,
  byId,
  drag,
  held,
  today,
  cal,
}: {
  allProjects: ProjectListItemDTO[];
  dependencies: DependencyDTO[];
  byId: Map<number, ProjectListItemDTO>;
  drag: DragState | null;
  /** The move being checked or waiting for confirmation. */
  held: ReturnType<typeof useMoveProject>["held"];
  today: ISODate;
  cal: ReturnType<typeof useWorkingCalendar>;
}) {
  const statuses = useMemo(
    () =>
      new Map(
        allProjects.map((p) => [
          p.id,
          p.status === "completed" || p.status === "archived"
            ? NOT_BEHIND
            : scheduleStatus({ startDate: p.startDate, endDate: p.predictedEndDate }, p.progress, today, cal),
        ]),
      ),
    [allProjects, today, cal],
  );

  const schedule = useMemo(
    () =>
      new Map(
        allProjects.map((p) => [
          p.id,
          {
            id: p.id,
            startDate: p.startDate,
            endDate: p.predictedEndDate,
            isPinned: p.isPinned || p.status === "completed" || p.status === "archived",
            completedOn: p.status === "completed" || p.status === "archived" ? p.actualEndDate : null,
            inProgress: p.status === "active",
          },
        ]),
      ),
    [allProjects],
  );
  const scheduleDeps = useMemo(
    () =>
      dependencies.map((d) => ({
        sourceProjectId: d.sourceProjectId,
        targetProjectId: d.targetProjectId,
        type: d.type,
        lagDays: d.lagDays,
      })),
    [dependencies],
  );

  // Live preview with the same scheduler the server uses: while dragging, or while a
  // move is being checked / waiting for confirmation.
  const preview = useMemo((): ShiftResult | null => {
    let target: { id: number; start: ISODate; end: ISODate } | null = null;
    if (drag && drag.deltaDays !== 0) {
      const p = byId.get(drag.projectId)!;
      const range = drag.edge
        ? edgeRange(p.startDate, p.predictedEndDate, drag.edge, drag.deltaDays, cal)
        : moveRange(p.startDate, p.predictedEndDate, drag.deltaDays, cal);
      target = { id: p.id, ...range };
    } else if (held) {
      target = { id: held.projectId, start: held.startDate, end: held.predictedEndDate };
    }
    if (!target) return null;
    try {
      return previewMove(target.id, target.start, target.end, schedule, scheduleDeps, cal);
    } catch {
      return null;
    }
  }, [drag, held, byId, schedule, scheduleDeps, cal]);

  const display = (p: ProjectListItemDTO): DisplayDates => {
    const c = preview?.changes.get(p.id);
    return c ? { start: c.newStart, end: c.newEnd, shifted: true } : { start: p.startDate, end: p.predictedEndDate, shifted: false };
  };
  const conflictIds = new Set(preview?.conflicts.map((c) => c.projectId));

  return { statuses, preview, display, conflictIds };
}
