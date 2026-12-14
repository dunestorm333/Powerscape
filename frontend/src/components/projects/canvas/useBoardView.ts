import type { PhaseDTO, PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { useMemo } from "react";
import { splitHidden, type KanbanFilterState } from "../../../lib/kanbanFilters";
import { subtasksByParent, tasksByPhase } from "../../../lib/phaseCanvas";

/**
 * What the canvas shows: the phases and tasks, how Team Board groups phases by project, and which
 * cards the filters leave visible in each phase.
 */
export function useBoardView({
  list,
  teamBoard,
  projectId,
  filters,
}: {
  list: PhaseListDTO | undefined;
  teamBoard: boolean;
  projectId: number;
  filters: KanbanFilterState;
}) {
  const phases = useMemo(() => list?.phases ?? [], [list]);
  /**
   * Team Board's layout: runs of phases that share a project, in board order. The phases with no
   * project come first, loose; each project's unscheduled phases follow in a group of their own.
   * Elsewhere the whole canvas is one run.
   */
  const boardGroups = useMemo(() => {
    const out: { project: NonNullable<PhaseDTO["board"]>["project"]; phases: PhaseDTO[]; offset: number }[] = [];
    phases.forEach((p, i) => {
      const project = teamBoard ? (p.board?.project ?? null) : null;
      const last = out.at(-1);
      if (last && (last.project?.id ?? null) === (project?.id ?? null)) last.phases.push(p);
      else out.push({ project, phases: [p], offset: i });
    });
    return out;
  }, [phases, teamBoard]);
  // Team Board's Projects filter: each project with phases on the board.
  const boardProjects = useMemo(() => {
    if (!teamBoard) return undefined;
    const list: { id: number; name: string; color: string | null }[] = [];
    for (const g of boardGroups) if (g.project && !list.some((p) => p.id === g.project!.id)) list.push(g.project);
    return list;
  }, [teamBoard, boardGroups]);
  // The groups that show, by project id (the board's own id for its phases with no project), or
  // null for all of them. The board's own phases always show: the Projects toggle off hides every
  // project's phases, and picking projects (those still on the board) hides the others'.
  const shownProjects = useMemo(() => {
    if (!teamBoard) return null;
    if (filters.hideProjects === true) return new Set([projectId]);
    const picked = (filters.projectIds ?? []).filter((id) => boardProjects?.some((p) => p.id === id));
    return picked.length > 0 ? new Set([projectId, ...picked]) : null;
  }, [teamBoard, filters.hideProjects, filters.projectIds, boardProjects, projectId]);
  const tasks = useMemo(() => list?.tasks ?? [], [list]);
  // Each phase's top-level tasks, one card each (a linked task is still its own card).
  const groups = useMemo(() => tasksByPhase(phases, tasks), [phases, tasks]);
  // The filters hide cards (with their sub-tasks) that don't match; phases stay and count what is hidden.
  // Cards keep their order: priority is shown on each card, never used to sort them.
  const subtaskMap = useMemo(() => subtasksByParent(tasks), [tasks]);
  const shown = useMemo(() => {
    const visible = new Map<number, TaskDTO[]>();
    const hidden = new Map<number, number>();
    for (const [phaseId, list] of groups) {
      const split = splitHidden(list, filters, subtaskMap);
      visible.set(phaseId, split.visible);
      hidden.set(phaseId, split.hidden);
    }
    return { visible, hidden };
  }, [groups, filters, subtaskMap]);
  const parentIds = useMemo(() => [...new Set(tasks.filter((t) => t.parentId !== null).map((t) => t.parentId!))], [tasks]);
  // The board-wide expand control shows when there is something to expand: sub-tasks or descriptions.
  const expandable = useMemo(() => tasks.some((t) => t.parentId !== null || t.description.trim() !== ""), [tasks]);
  return { phases, tasks, boardGroups, boardProjects, shownProjects, groups, shown, parentIds, expandable };
}
