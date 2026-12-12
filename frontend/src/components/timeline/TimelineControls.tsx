import { ChevronsDownUp, ChevronsUpDown, Lock, LockOpen, Plus } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { crossFade, pageIn } from "../../lib/animations";
import type { RoadmapFilterState } from "../../lib/roadmapFilters";
import { useUiStore } from "../../stores/uiStore";
import { ChainsToggle } from "../board/ChainsToggle";
import { PILL_GROUP, PILL_ITEM } from "../shared/ui";
import type { ChipDrag } from "./chipDrag";
import { RoadmapFilters } from "./RoadmapFilters";
import { ZoomPill } from "./ZoomPill";

/**
 * The roadmap's toolbar: zoom, the filter bar, and the actions pill (chains, move lock, expand or
 * collapse all, Today and New project).
 */
export function TimelineControls({
  onToday,
  onCreate,
  projectIds,
  filters,
  onFiltersChange,
  canDragTags,
  canDragMembers,
  chipDragging,
  onChipDrag,
}: {
  onToday: () => void;
  /** Absent for those who can't create projects (only workspace admins and the Global Admin can). */
  onCreate?: () => void;
  /** The projects shown (those the filters let through). */
  projectIds: readonly number[];
  filters: RoadmapFilterState;
  onFiltersChange: (next: RoadmapFilterState) => void;
  canDragTags: boolean;
  canDragMembers: boolean;
  chipDragging: boolean;
  onChipDrag: (drag: ChipDrag | null) => void;
}) {
  const locked = useUiStore((s) => s.moveLocked);
  const toggleMoveLock = useUiStore((s) => s.toggleMoveLock);
  const expanded = useUiStore((s) => s.expandedProjects);
  const setExpandedProjects = useUiStore((s) => s.setExpandedProjects);
  // Collapse all while any shown project shows its phases, otherwise expand all; hidden projects keep their state.
  const anyExpanded = projectIds.some((id) => expanded.has(id));
  const toggleAll = () => {
    const rest = [...expanded].filter((id) => !projectIds.includes(id));
    setExpandedProjects(anyExpanded ? rest : [...rest, ...projectIds]);
  };
  return (
    // Floats: a card like the boards' filter bar, an 8px gap clear of the sidebar, the header and the timeline.
    <div data-roadmap-controls className="relative mt-2 mr-2 mb-2 flex shrink-0 items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 shadow-lg shadow-black/20 px-4 py-3">
      {/* One row at every width: the zoom pill on the left, the filter bar beside it and the actions
          pill on the right. The zoom and actions pills keep their size; the filter bar takes what is
          left and scrolls sideways when its chips don't fit, so nothing wraps onto a row of its own. */}
      <div data-roadmap-toolbar className="flex min-w-0 flex-1 flex-nowrap items-center gap-3">
        <div className="shrink-0">
          <ZoomPill />
        </div>
        <RoadmapFilters
          value={filters}
          onChange={onFiltersChange}
          canDragTags={canDragTags}
          canDragMembers={canDragMembers}
          dragging={chipDragging}
          onDragChange={onChipDrag}
        />
        <div className={`ml-auto flex shrink-0 ${PILL_GROUP}`}>
        <ChainsToggle hidden={filters.hideChains === true} onChange={(hidden) => onFiltersChange({ ...filters, hideChains: hidden })} what="projects" />
        <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
        <MoveLockToggle locked={locked} onToggle={toggleMoveLock} />
        <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
        <button
          type="button"
          onClick={toggleAll}
          disabled={projectIds.length === 0}
          className={`${PILL_ITEM} text-zinc-500 hover:text-zinc-200 disabled:cursor-not-allowed disabled:opacity-50`}
        >
          {anyExpanded ? <ChevronsDownUp size={14} aria-hidden /> : <ChevronsUpDown size={14} aria-hidden />}
          {anyExpanded ? "Collapse all" : "Expand all"}
        </button>
        <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
        <button type="button" onClick={onToday} className={`${PILL_ITEM} text-zinc-500 hover:text-zinc-200`}>
          Today
        </button>
        {onCreate && (
          <>
            <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
            <button
              type="button"
              onClick={onCreate}
              className={`${PILL_ITEM} bg-indigo-500 text-[color:var(--on-accent,#fff)] hover:bg-indigo-400`}
            >
              <Plus size={14} aria-hidden />
              New project
            </button>
          </>
        )}
        </div>
      </div>
    </div>
  );
}

/**
 * The roadmap's move lock. Locked (the default on every visit), dragging a project scrolls the
 * roadmap; unlocked, it moves the project. The icon and word swap with a short turn and fade (a
 * plain fade under reduced motion), and the pill's tint eases between the two states.
 */
function MoveLockToggle({ locked, onToggle }: { locked: boolean; onToggle: () => void }) {
  const reduced = useReducedMotion() ?? false;
  const enter = reduced ? { opacity: 0 } : { opacity: 0, scale: 0.6, rotate: locked ? -20 : 20 };
  return (
    <button
      type="button"
      aria-pressed={locked}
      data-move-lock={locked ? "locked" : "unlocked"}
      title={
        locked
          ? "Locked: dragging scrolls the roadmap"
          : "Unlocked: dragging moves projects"
      }
      onClick={onToggle}
      className={`${PILL_ITEM} ${
        locked ? "bg-indigo-500/15 text-indigo-200 hover:text-indigo-100" : "bg-amber-400/15 text-amber-200 hover:text-amber-100"
      }`}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={locked ? "locked" : "unlocked"}
          className="inline-flex items-center gap-1.5"
          initial={enter}
          animate={{ opacity: 1, scale: 1, rotate: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
          transition={reduced ? crossFade : pageIn}
        >
          {locked ? <Lock size={14} aria-hidden /> : <LockOpen size={14} aria-hidden />}
          {locked ? "Locked" : "Unlocked"}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}
