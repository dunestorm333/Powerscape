import { useProjectTags } from "../../queries/useProjectTags";
import { useUsers } from "../../queries/useTeam";
import { toggleId } from "../../lib/kanbanFilters";
import { PROJECT_STATUS_LABEL } from "@powerscape/shared";
import { hasRoadmapFilters, NO_ROADMAP_FILTERS, ROADMAP_STATUSES, type RoadmapFilterState } from "../../lib/roadmapFilters";
import { AddProjectTagButton } from "../board/FilterAdders";
import { ChipSection, FilterScroller, NONE, useChipOverflow, type Chip } from "../board/KanbanFilters";
import { Button } from "../shared/ui";
import { CHIP_DRAG_TYPE, type ChipDrag } from "./chipDrag";

/**
 * The roadmap's filter bar, on one row that scrolls sideways rather than wrapping: Status (Planning,
 * Active, Completed) and the Kanban filters' chip sections, Project tags and Members (no Completion toggle). Chips filter the roadmap and, where `canDragTags` / `canDragMembers`, can
 * be dragged onto a project to tag it or add a member. The Chains toggle is in the actions pill.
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

  const statuses = value.statuses ?? [];
  const statusChips: Chip[] = ROADMAP_STATUSES.map((status, i) => {
    const label = PROJECT_STATUS_LABEL[status];
    return {
      key: `status-${status}`,
      id: i,
      name: label,
      on: statuses.includes(status),
      title: (on) => (on ? `Stop filtering by ${label}` : `Show only ${label.toLowerCase()} projects`),
      toggle: () => onChange({ ...value, statuses: statuses.includes(status) ? statuses.filter((s) => s !== status) : [...statuses, status] }),
      drag: {},
    };
  });

  // One row: the chips fold into their "+n" lists, and the row scrolls sideways when even that won't fit.
  const { rootRef, measureRef, hidden } = useChipOverflow([statusChips, tagChips, memberChips], hasRoadmapFilters(value));

  const pillContent = (hide: ReadonlySet<string>) => (
    <>
      <ChipSection label="Status" chips={statusChips} hidden={hide} draggable={false} dragging={dragging} />
      <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
      <ChipSection label="Project tags" chips={tagChips} hidden={hide} draggable={canDragTags} dragging={dragging} action={<AddProjectTagButton />} />
      {memberChips.length > 0 && <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />}
      <ChipSection label="Members" chips={memberChips} hidden={hide} draggable={canDragMembers} dragging={dragging} />
    </>
  );

  return (
    <div ref={rootRef} role="search" aria-label="Filter projects" className="relative flex min-w-0 flex-1 items-center">
      <FilterScroller>
        <div role="group" aria-label="Status, project tags and members" className="inline-flex shrink-0 items-center rounded-2xl border border-zinc-700 bg-zinc-950/60 p-1">
          {pillContent(hidden)}
        </div>
        {hasRoadmapFilters(value) && (
          <Button variant="ghost" data-clear-filters className="shrink-0 !px-2 !py-1 text-xs" onClick={() => onChange({ ...NO_ROADMAP_FILTERS, hideChains: value.hideChains })}>
            Clear filters
          </Button>
        )}
      </FilterScroller>
      {/* An invisible copy with every chip, measured to see how many fit. Outside the scroller, so its
          width never adds to what the row can scroll. */}
      <div ref={measureRef} aria-hidden inert className="pointer-events-none invisible absolute h-0 w-max overflow-hidden">
        <div className="inline-flex items-center rounded-2xl border border-zinc-700 p-1">{pillContent(NONE)}</div>
      </div>
    </div>
  );
}
