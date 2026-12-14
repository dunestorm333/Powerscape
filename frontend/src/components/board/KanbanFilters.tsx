import type { TaskPriority, TaskStatus } from "@powerscape/shared";
import { motion } from "motion/react";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useAnchoredPopover } from "../../hooks/useAnchoredPopover";
import { barSpring } from "../../lib/animations";
import { tagChipStyle } from "../../lib/tagStyle";
import { useTags } from "../../queries/useTags";
import { useProfileColors } from "../../queries/useTeam";
import { hasActiveFilters, NO_FILTERS, toggleId, type CompletionFilter, type KanbanFilterState } from "../../lib/kanbanFilters";
import { PRIORITIES_HIGH_FIRST, PRIORITY_COLOR, TASK_PRIORITY_LABEL } from "../../lib/priority";
import { Button } from "../shared/ui";
import { AddMemberButton, AddTagButton } from "./FilterAdders";
import { ASSIGN_DRAG_TYPE, CanvasContext } from "../projects/canvasContext";

export type { TaskStatus };

const COMPLETION: { value: CompletionFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "done", label: "Done" },
];

// Each chip has its own border (and a grab cursor on the canvas) to show it can be dragged onto a task.
const chipClass = (on: boolean, draggable: boolean) =>
  `relative mx-0.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${draggable ? "cursor-grab active:cursor-grabbing" : ""} ${
    on ? "border-zinc-500 text-zinc-100" : "border-zinc-700 text-zinc-500 hover:border-zinc-600 hover:text-zinc-200"
  }`;

// A coloured chip draws its colour in a backdrop behind the label, so it has no border of its own.
const tagChipClass = (on: boolean, draggable: boolean) =>
  `group relative mx-0.5 rounded-full border border-transparent px-2.5 py-0.5 text-xs font-medium transition-colors ${
    draggable ? "cursor-grab active:cursor-grabbing" : ""
  } ${on ? "" : "text-zinc-200 hover:text-white"}`;

/** The toggle's highlight, behind a selected chip. */
function SelectedBackdrop() {
  return <motion.span aria-hidden initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={barSpring} className="absolute inset-0 rounded-full bg-zinc-800" />;
}

export const NONE: ReadonlySet<string> = new Set();

/** Width reserved for a section's overflow button ("+3 ▾"). */
const OVERFLOW_BUTTON = 52;

export interface Chip {
  /** Unique across sections, e.g. "tag-3". */
  key: string;
  id: number;
  name: string;
  /** A tag's colour or a member's profile colour: the chip wears it as a gradient. */
  color?: string;
  on: boolean;
  title: (on: boolean) => string;
  toggle: () => void;
  drag: object;
}

function ChipButton({ chip, draggable }: { chip: Chip; draggable: boolean }) {
  // A tag or member chip wears its colour's gradient, faded until it is selected; other chips get the plain highlight.
  const tag = chip.color ? tagChipStyle(chip.color) : null;
  return (
    <button
      type="button"
      data-chip={chip.key}
      aria-pressed={chip.on}
      title={chip.title(chip.on)}
      {...chip.drag}
      onClick={chip.toggle}
      className={tag ? tagChipClass(chip.on, draggable) : chipClass(chip.on, draggable)}
      style={tag && chip.on ? { color: tag.color, textShadow: tag.textShadow } : undefined}
    >
      {tag ? (
        <span
          aria-hidden
          data-tag-backdrop
          className={`absolute inset-0 rounded-full transition-opacity duration-200 motion-reduce:transition-none ${
            chip.on ? "opacity-100" : "opacity-30 group-hover:opacity-50"
          }`}
          style={{ backgroundColor: tag.backgroundColor, backgroundImage: tag.backgroundImage, boxShadow: tag.boxShadow }}
        />
      ) : (
        chip.on && <SelectedBackdrop />
      )}
      <span className="relative inline-flex items-center gap-1.5">{chip.name}</span>
    </button>
  );
}

/** A labelled run of chips; the `hidden` ones (those that don't fit the bar) sit in a list behind a small arrow button. */
export function ChipSection({
  label,
  chips,
  hidden,
  draggable,
  action,
  lead,
  dragging: draggingOverride,
}: {
  label: string;
  chips: Chip[];
  hidden: ReadonlySet<string>;
  draggable: boolean;
  action?: ReactNode;
  /** Shown after the label, before the chips (Team Board's Projects toggle). */
  lead?: ReactNode;
  /** A chip is being dragged (the canvas knows by itself); the overflow list hides so what is beneath it can take the drop. */
  dragging?: boolean;
}) {
  const canvas = useContext(CanvasContext);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Fixed under its button, so the bar's sideways scroller doesn't clip it.
  useAnchoredPopover(open, moreRef, listRef);
  const shown = chips.filter((c) => !hidden.has(c.key));
  const rest = chips.filter((c) => hidden.has(c.key));
  // While a chip from the list is dragged, the list is hidden (not unmounted, which would end the drag) so tasks beneath it can be dropped on.
  const dragging = draggingOverride ?? canvas?.drag?.kind === "assign";

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (chips.length === 0 && !action && !lead) return null;
  return (
    <div role="group" aria-label={label} className="flex items-center whitespace-nowrap">
      <span className="px-2 text-xs text-zinc-500 @max-[640px]:hidden">{label}</span>
      {lead}
      {shown.map((c) => (
        <ChipButton key={c.id} chip={c} draggable={draggable} />
      ))}
      {rest.length > 0 && (
        <div ref={wrapRef} className="relative">
          <button
            ref={moreRef}
            type="button"
            aria-haspopup="true"
            aria-expanded={open}
            aria-label={`${rest.length} more ${label.toLowerCase()}`}
            title={`${rest.length} more ${label.toLowerCase()}`}
            onClick={() => setOpen((o) => !o)}
            className="mx-0.5 inline-flex items-center gap-0.5 rounded-full border border-zinc-700 px-1.5 py-0.5 text-xs text-zinc-500 transition-colors hover:border-zinc-600 hover:text-zinc-200"
          >
            +{rest.length}
            <ChevronDown size={12} aria-hidden className={`transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
          {open && (
            <div
              ref={listRef}
              role="group"
              aria-label={`More ${label.toLowerCase()}`}
              className={`fixed top-0 left-0 z-50 flex max-h-72 w-max max-w-64 flex-col items-start gap-1 overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900 p-1.5 shadow-xl ${
                dragging ? "invisible" : ""
              }`}
            >
              {rest.map((c) => (
                <ChipButton key={c.id} chip={c} draggable={draggable} />
              ))}
            </div>
          )}
        </div>
      )}
      {action}
    </div>
  );
}

/**
 * Chips that don't fit the bar's width move into each section's overflow list (selected ones never
 * do). The bar is always one row: the pill gets what the `leading` element (a toggle beside it)
 * and the clear button leave, and never drops to a row of its own. When even the emptiest pill
 * doesn't fit (a narrow window, or many selected chips, which never fold away), the row scrolls
 * sideways in its FilterScroller. Returns the hidden chip keys and the ref of an invisible copy of
 * the pill with every chip, which is measured.
 */
export function useChipOverflow(sectionChips: Chip[][], active: boolean) {
  const rootRef = useRef<HTMLDivElement>(null);
  const leadingRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(NONE);
  const layoutKey = `${active}|` + sectionChips.flat().map((c) => `${c.key}:${c.name}:${c.on ? 1 : 0}`).join("|");
  useLayoutEffect(() => {
    const root = rootRef.current;
    const measure = measureRef.current;
    const leading = leadingRef.current;
    if (!root || !measure) return;
    const fit = () => {
      const pill = measure.firstElementChild as HTMLElement | null;
      if (!pill) return;
      // The items sit in the FilterScroller, whose gap separates them.
      const row = root.querySelector<HTMLElement>("[data-filter-scroller]") ?? root;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const clear = root.querySelector<HTMLElement>("[data-clear-filters]");
      const avail = root.clientWidth - (leading ? leading.offsetWidth + gap : 0) - (clear ? clear.offsetWidth + gap : 0);
      const widths = new Map<string, number>();
      measure.querySelectorAll<HTMLElement>("[data-chip]").forEach((el) => widths.set(el.dataset.chip!, el.offsetWidth + 4));
      const sections = sectionChips.map((chips) => chips.map((c) => c.key));
      const on = new Set(sectionChips.flat().filter((c) => c.on).map((c) => c.key));
      const cost = (shown: string[][]) =>
        pill.offsetWidth -
        [...widths.values()].reduce((a, b) => a + b, 0) +
        shown.flat().reduce((a, k) => a + (widths.get(k) ?? 0), 0) +
        shown.filter((k, i) => k.length < sections[i]!.length).length * OVERFLOW_BUTTON;
      // Drops chips from the end of the section with the most that can go, until the pill fits.
      const reduce = (room: number) => {
        const shown = sections.map((keys) => [...keys]);
        while (cost(shown) > room) {
          const removable = shown.map((keys) => keys.filter((k) => !on.has(k)));
          const i = removable.reduce((best, r, j) => (r.length > removable[best]!.length ? j : best), 0);
          const last = removable[i]!.at(-1);
          if (last === undefined) break;
          shown[i] = shown[i]!.filter((k) => k !== last);
        }
        return shown;
      };
      const shown = reduce(avail);
      const keep = new Set(shown.flat());
      const next = new Set(sections.flat().filter((k) => !keep.has(k)));
      setHidden((prev) => (prev.size === next.size && [...next].every((k) => prev.has(k)) ? prev : next));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(root);
    if (leading) observer.observe(leading);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);
  return { rootRef, leadingRef, measureRef, hidden };
}

/**
 * The filter bar's one row: the toggle, the chip pill and Clear filters side by side, never
 * wrapping. It takes whatever width the view's buttons beside it leave (they keep their size) and,
 * when that is less than its items need, scrolls sideways (`.filter-scroll`, a thin or overlay bar)
 * instead of breaking onto a second row. A vertical wheel turn scrolls it sideways while it
 * overflows, as the header has no vertical scroll of its own to give it. The items don't shrink
 * (`shrink-0` on each), so they overflow into the scroll rather than squashing the pill. The
 * vertical padding (cancelled by a matching negative margin) keeps focus rings from being clipped
 * by the scroller. Popovers inside are fixed-positioned (useAnchoredPopover) so it doesn't clip
 * them either.
 */
export function FilterScroller({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY === 0 || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      const next = Math.max(0, Math.min(max, el.scrollLeft + e.deltaY));
      if (next === el.scrollLeft) return;
      e.preventDefault();
      el.scrollLeft = next;
    };
    // Not passive: preventDefault stops the turn from also scrolling whatever is behind the header.
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  return (
    <div ref={ref} data-filter-scroller className="filter-scroll -my-1 flex min-w-0 flex-1 flex-nowrap items-center gap-x-4 overflow-x-auto overflow-y-hidden py-1">
      {children}
    </div>
  );
}

/**
 * Team Board's Projects toggle: a small switch that shows or hides every project's phases (the
 * board's own phases always show). Off, the project chips go too, as there is nothing to pick.
 */
function ProjectsSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="Show projects"
      data-projects-toggle
      title={on ? "Hide the projects' phases" : "Show the projects' phases"}
      onClick={() => onChange(!on)}
      className={`relative mx-0.5 inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors ${
        on ? "border-zinc-500 bg-zinc-600" : "border-zinc-700 bg-zinc-800 hover:border-zinc-600"
      }`}
    >
      <motion.span
        aria-hidden
        className={`absolute top-1/2 left-0.5 size-2.5 -translate-y-1/2 rounded-full ${on ? "bg-zinc-100" : "bg-zinc-500"}`}
        animate={{ x: on ? 12 : 0 }}
        transition={barSpring}
      />
    </button>
  );
}

const togglePriority = (list: readonly TaskPriority[], p: TaskPriority) => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]);

/**
 * Filter bar for Kanban boards: Completion status, Priority and Tags (any of the selected) and,
 * when `members` is given, Members. Team Board also passes `projects`, whose chips show only the
 * selected projects' phases.
 */
export function KanbanFilters({
  value,
  onChange,
  members,
  projects,
  addMember,
}: {
  value: KanbanFilterState;
  onChange: (next: KanbanFilterState) => void;
  members?: { id: number; name: string }[];
  /** The projects whose phases are on the board, each with its colour. */
  projects?: { id: number; name: string; color: string | null }[];
  /** Shows a + after the members that adds a workspace user to this project; omit when the user can't. */
  addMember?: { projectId: number; memberIds: readonly number[] };
}) {
  const { data: tags = [] } = useTags();
  const profileColors = useProfileColors();
  const pillId = useId();
  // On the canvas, a chip can also be dragged onto a task to tag it or assign it.
  const canvas = useContext(CanvasContext);
  const dragProps = (item: { what: "tag" | "member"; id: number } | { what: "priority"; priority: TaskPriority }, label: string) =>
    canvas?.canEdit
      ? {
          draggable: true,
          onDragStart: (e: React.DragEvent) => {
            e.dataTransfer.effectAllowed = "copy";
            e.dataTransfer.setData(ASSIGN_DRAG_TYPE, `${item.what}:${item.what === "priority" ? item.priority : item.id}`);
            e.dataTransfer.setData("text/plain", label);
            canvas.setDrag({ kind: "assign", ...item });
          },
          onDragEnd: canvas.endDrag,
        }
      : {};

  const priorityChips: Chip[] = PRIORITIES_HIGH_FIRST.map((p, i) => {
    const label = TASK_PRIORITY_LABEL[p];
    return {
      key: `priority-${p}`,
      id: i,
      name: label,
      color: PRIORITY_COLOR[p],
      on: value.priorities.includes(p),
      title: (on) => (on ? `Stop filtering by ${label} priority` : `Show only ${label} priority tasks. Drag onto a task to give it this priority`),
      toggle: () => onChange({ ...value, priorities: togglePriority(value.priorities, p) }),
      drag: dragProps({ what: "priority", priority: p }, `${label} priority`),
    };
  });

  const tagChips: Chip[] = tags.map((tag) => ({
    key: `tag-${tag.id}`,
    id: tag.id,
    name: tag.name,
    color: tag.color,
    on: value.tagIds.includes(tag.id),
    title: (on) => (on ? `Stop filtering by ${tag.name}` : `Show only tasks tagged ${tag.name}. Drag onto a task to tag it`),
    toggle: () => onChange({ ...value, tagIds: toggleId(value.tagIds, tag.id) }),
    drag: dragProps({ what: "tag", id: tag.id }, tag.name),
  }));
  const memberChips: Chip[] = (members ?? []).map((m) => ({
    key: `member-${m.id}`,
    id: m.id,
    name: m.name,
    color: profileColors.get(m.id),
    on: value.memberIds.includes(m.id),
    title: (on) => (on ? `Stop filtering by ${m.name}` : `Show only ${m.name}'s tasks. Drag onto a task to assign it`),
    toggle: () => onChange({ ...value, memberIds: toggleId(value.memberIds, m.id) }),
    drag: dragProps({ what: "member", id: m.id }, m.name),
  }));

  const projectsShown = value.hideProjects !== true;
  const projectChips: Chip[] = (projectsShown ? (projects ?? []) : []).map((p) => ({
    key: `project-${p.id}`,
    id: p.id,
    name: p.name,
    color: p.color ?? undefined,
    on: value.projectIds?.includes(p.id) ?? false,
    title: (on) => (on ? `Stop filtering by ${p.name}` : `Show only ${p.name}'s phases`),
    toggle: () => onChange({ ...value, projectIds: toggleId(value.projectIds ?? [], p.id) }),
    // A project isn't something a task can be given, so its chip isn't dragged.
    drag: {},
  }));

  const { rootRef, leadingRef: completionRef, measureRef, hidden } = useChipOverflow(
    [projectChips, priorityChips, tagChips, memberChips],
    hasActiveFilters(value),
  );

  const pillContent = (hide: ReadonlySet<string>) => (
    <>
      {(projects?.length ?? 0) > 0 && (
        <>
          <ChipSection
            label="Projects"
            chips={projectChips}
            hidden={hide}
            draggable={false}
            lead={<ProjectsSwitch on={projectsShown} onChange={(on) => onChange({ ...value, hideProjects: on ? undefined : true })} />}
          />
          <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
        </>
      )}
      <ChipSection label="Priority" chips={priorityChips} hidden={hide} draggable={canvas?.canEdit === true} />
      {(tagChips.length > 0 || canvas?.canEdit || memberChips.length > 0 || addMember) && <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />}
      <ChipSection label="Tags" chips={tagChips} hidden={hide} draggable={canvas?.canEdit === true} action={canvas?.canEdit ? <AddTagButton /> : undefined} />
      {(tagChips.length > 0 || canvas?.canEdit) && (memberChips.length > 0 || addMember) && <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />}
      <ChipSection
        label="Members"
        chips={memberChips}
        hidden={hide}
        draggable={canvas?.canEdit === true}
        action={addMember ? <AddMemberButton projectId={addMember.projectId} memberIds={addMember.memberIds} /> : undefined}
      />
    </>
  );

  return (
    <div ref={rootRef} role="search" aria-label="Filter tasks" className="relative flex min-w-0 flex-1 items-center">
      <FilterScroller>
      <div ref={completionRef} role="group" aria-label="Completion" className="inline-flex shrink-0 rounded-full border border-zinc-700 bg-zinc-950/60 p-1">
        {COMPLETION.map((c) => (
          <button
            key={c.value}
            type="button"
            aria-pressed={value.completion === c.value}
            onClick={() => onChange({ ...value, completion: c.value })}
            className={`relative rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
              value.completion === c.value ? "text-zinc-100" : "text-zinc-500 hover:text-zinc-200"
            }`}
          >
            {value.completion === c.value && (
              <motion.span layoutId={`${pillId}-completion-pill`} className="absolute inset-0 rounded-full bg-zinc-800" transition={barSpring} />
            )}
            <span className="relative">{c.label}</span>
          </button>
        ))}
      </div>

      <div role="group" aria-label={(projects?.length ?? 0) > 0 ? "Projects, priority, tags and members" : "Priority, tags and members"} className="inline-flex shrink-0 items-center rounded-2xl border border-zinc-700 bg-zinc-950/60 p-1">
        {pillContent(hidden)}
      </div>
      {hasActiveFilters(value) && (
        <Button variant="ghost" data-clear-filters className="shrink-0 !px-2 !py-1 text-xs" onClick={() => onChange({ ...NO_FILTERS, hideChains: value.hideChains })}>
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
