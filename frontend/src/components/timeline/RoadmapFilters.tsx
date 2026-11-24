import { motion, useReducedMotion } from "motion/react";
import { Link2, Link2Off } from "lucide-react";
import { barSpring, crossFade } from "../../lib/animations";
import { useProjectTags } from "../../queries/useProjectTags";
import { useUsers } from "../../queries/useTeam";
import { toggleId } from "../../lib/kanbanFilters";
import { hasRoadmapFilters, NO_ROADMAP_FILTERS, type RoadmapFilterState } from "../../lib/roadmapFilters";
import { AddProjectTagButton } from "../board/FilterAdders";
import { ChipSection, NONE, useChipOverflow, type Chip } from "../board/KanbanFilters";
import { Button } from "../shared/ui";
import { CHIP_DRAG_TYPE, type ChipDrag } from "./chipDrag";

/**
 * The roadmap's filter bar, on one row: a Chains toggle that shows or hides the links between projects, then
 * the Kanban filters' chip sections, Project tags and Members (no Completion toggle). Chips filter
 * the roadmap and, where `canDragTags` / `canDragMembers`, can be dragged onto a project to tag it
 * or add a member.
 */
export function RoadmapFilters({
  value,
  onChange,
  canDragTags,
  canDragMembers,
  dragging,
  onDragChange,
}: {
  value: RoadmapFilterState;
  onChange: (next: RoadmapFilterState) => void;
  canDragTags: boolean;
  canDragMembers: boolean;
  /** A chip is being dragged: the overflow lists hide so the projects beneath can take the drop. */
  dragging: boolean;
  onDragChange: (drag: ChipDrag | null) => void;
}) {
  const { data: tags = [] } = useProjectTags();
  const { data: users = [] } = useUsers();
  const reduced = useReducedMotion() ?? false;
  const hideChains = value.hideChains === true;

  const dragProps = (allowed: boolean, what: ChipDrag["what"], id: number, label: string) =>
    allowed
      ? {
          draggable: true,
          onDragStart: (e: React.DragEvent) => {
            e.dataTransfer.effectAllowed = "copy";
            e.dataTransfer.setData(CHIP_DRAG_TYPE, `${what}:${id}`);
            e.dataTransfer.setData("text/plain", label);
            onDragChange({ what, id });
          },
          onDragEnd: () => onDragChange(null),
        }
      : {};

  const tagChips: Chip[] = tags.map((tag) => ({
    key: `tag-${tag.id}`,
    id: tag.id,
    name: tag.name,
    color: tag.color,
    on: value.tagIds.includes(tag.id),
    title: (on) => (on ? `Stop filtering by ${tag.name}` : `Show only projects tagged ${tag.name}${canDragTags ? ". Drag onto a project to tag it" : ""}`),
    toggle: () => onChange({ ...value, tagIds: toggleId(value.tagIds, tag.id) }),
    drag: dragProps(canDragTags, "tag", tag.id, tag.name),
  }));
  const memberChips: Chip[] = users
    .filter((u) => u.isActive || value.memberIds.includes(u.id))
    .map((u) => ({
      key: `member-${u.id}`,
      id: u.id,
      name: u.displayName,
      color: u.accentColor,
      on: value.memberIds.includes(u.id),
      title: (on) => (on ? `Stop filtering by ${u.displayName}` : `Show only ${u.displayName}'s projects${canDragMembers ? ". Drag onto a project to add them" : ""}`),
      toggle: () => onChange({ ...value, memberIds: toggleId(value.memberIds, u.id) }),
      drag: dragProps(canDragMembers, "member", u.id, u.displayName),
    }));

  // One row: the chips fold into their "+n" lists rather than wrapping below the Chains toggle.
  const { rootRef, leadingRef, measureRef, hidden } = useChipOverflow([tagChips, memberChips], hasRoadmapFilters(value), { wrap: false });

  const pillContent = (hide: ReadonlySet<string>) => (
    <>
      <ChipSection label="Project tags" chips={tagChips} hidden={hide} draggable={canDragTags} dragging={dragging} action={<AddProjectTagButton />} />
      {memberChips.length > 0 && <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />}
      <ChipSection label="Members" chips={memberChips} hidden={hide} draggable={canDragMembers} dragging={dragging} />
    </>
  );

  return (
    <div ref={rootRef} role="search" aria-label="Filter projects" className="relative flex min-w-0 flex-1 basis-72 flex-nowrap items-center gap-x-4">
      <div ref={leadingRef} className="inline-flex shrink-0 rounded-full border border-zinc-700 bg-zinc-950/60 p-1">
        <button
          type="button"
          aria-pressed={!hideChains}
          data-chains-toggle
          title={hideChains ? "Show the chains between projects" : "Hide the chains between projects"}
          onClick={() => onChange({ ...value, hideChains: !hideChains })}
          className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
            hideChains ? "text-zinc-500 hover:text-zinc-200" : "bg-zinc-800 text-zinc-100"
          }`}
        >
          <motion.span key={String(hideChains)} initial={{ opacity: 0, scale: reduced ? 1 : 0.7 }} animate={{ opacity: 1, scale: 1 }} transition={reduced ? crossFade : barSpring} className="flex">
            {hideChains ? <Link2Off size={12} aria-hidden /> : <Link2 size={12} aria-hidden />}
          </motion.span>
          Chains
        </button>
      </div>
      <div role="group" aria-label="Project tags and members" className="inline-flex min-w-0 shrink-0 items-center rounded-2xl border border-zinc-700 bg-zinc-950/60 p-1">
        {pillContent(hidden)}
      </div>
      {/* An invisible copy with every chip, measured to see how many fit. */}
      <div ref={measureRef} aria-hidden inert className="pointer-events-none invisible absolute h-0 w-max overflow-hidden">
        <div className="inline-flex items-center rounded-2xl border border-zinc-700 p-1">{pillContent(NONE)}</div>
      </div>
      {hasRoadmapFilters(value) && (
        <Button variant="ghost" data-clear-filters className="shrink-0 !px-2 !py-1 text-xs" onClick={() => onChange({ ...NO_ROADMAP_FILTERS, hideChains: value.hideChains })}>
          Clear filters
        </Button>
      )}
    </div>
  );
}
