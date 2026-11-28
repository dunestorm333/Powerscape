import { CalendarRange, ChevronsDownUp, ChevronsUpDown, Ellipsis, Link2, Link2Off, Plus } from "lucide-react";
import type { LayoutMode } from "../../../lib/phaseLayout";
import { ADD_PHASE_NOTE } from "../../../lib/reschedule";
import { ChainsToggle } from "../../board/ChainsToggle";
import { Menu, type MenuEntry } from "../../shared/Menu";
import { PILL_GROUP, PILL_ITEM } from "../../shared/ui";
import { LAYOUT_MODES, LAYOUT_OPTIONS, LayoutToggle } from "../LayoutToggle";

const ACTION_CLASS =
  PILL_ITEM + " text-zinc-500 hover:text-zinc-200 aria-pressed:bg-zinc-800 aria-pressed:text-zinc-100";

/**
 * The canvas actions: a pill of controls beside the Kanban filters, led by the Chains toggle. The filters get priority
 * for the width; when the container is too tight for the whole pill it collapses into one "…"
 * menu carrying the same actions, so the filter bar keeps as much room as possible. The layout
 * toggle is there even when `canEdit` is false (the editing actions are not), but only for users
 * who opted in to experimental features (`showLayout`): Horizontal and Auto are not released yet.
 */
export function CanvasActionsMenu({
  personal,
  canEdit,
  showLayout = true,
  layoutMode,
  changeLayoutMode,
  expandable,
  descriptionsOpen,
  onToggleDescriptions,
  onSchedule,
  canAddPhase,
  onAddPhase,
  chainsHidden,
  onChainsHiddenChange,
}: {
  personal: boolean;
  canEdit: boolean;
  /** Whether to offer the layout toggle (Horizontal and Auto are experimental features). */
  showLayout?: boolean;
  layoutMode: LayoutMode;
  changeLayoutMode: (mode: LayoutMode) => void;
  /** Whether any card has a description or sub-tasks to expand. */
  expandable: boolean;
  descriptionsOpen: boolean;
  onToggleDescriptions: () => void;
  onSchedule: () => void;
  /** The viewer may add a phase; an editor who can't sees the control disabled with the reason. */
  canAddPhase: boolean;
  onAddPhase: () => void;
  /** Whether the chains are hidden (the Chains toggle, the pill's first item). */
  chainsHidden: boolean;
  onChainsHiddenChange: (hidden: boolean) => void;
}) {
  const items: MenuEntry[] = [
    {
      label: chainsHidden ? "Show chains" : "Hide chains",
      icon: chainsHidden ? <Link2 size={14} aria-hidden /> : <Link2Off size={14} aria-hidden />,
      onSelect: () => onChainsHiddenChange(!chainsHidden),
    },
  ];
  if (showLayout) {
    items.push(
      "separator",
      { heading: "Phase layout" },
      ...LAYOUT_MODES.map((m) => ({
        label: `${m === layoutMode ? "✓ " : ""}${LAYOUT_OPTIONS[m].label}`,
        icon: LAYOUT_OPTIONS[m].icon,
        onSelect: () => changeLayoutMode(m),
      })),
    );
  }
  if (expandable) {
    items.push("separator", {
      label: descriptionsOpen ? "Collapse tasks" : "Expand tasks",
      icon: descriptionsOpen ? <ChevronsDownUp size={14} aria-hidden /> : <ChevronsUpDown size={14} aria-hidden />,
      onSelect: onToggleDescriptions,
    });
  }
  if (canEdit && !personal) {
    items.push({ label: "Schedule…", icon: <CalendarRange size={14} aria-hidden />, onSelect: onSchedule });
  }
  if (canEdit) {
    items.push(
      canAddPhase
        ? { label: "Add phase…", icon: <Plus size={14} aria-hidden />, onSelect: onAddPhase }
        : { label: "Add phase (owner or admin only)", icon: <Plus size={14} aria-hidden />, onSelect: () => {}, disabled: true },
    );
  }

  return (
    <>
      <div role="group" aria-label="Canvas actions" className={`hidden @min-[900px]:inline-flex ${PILL_GROUP}`}>
        <ChainsToggle hidden={chainsHidden} onChange={onChainsHiddenChange} what="phases and tasks" />
        {showLayout && (
          <>
            <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
            <LayoutToggle mode={layoutMode} onChange={changeLayoutMode} />
          </>
        )}
        {expandable && (
          <>
            <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
            <button
              type="button"
              aria-pressed={descriptionsOpen}
              aria-label={descriptionsOpen ? "Collapse tasks" : "Expand tasks"}
              title={descriptionsOpen ? "Collapse tasks" : "Expand tasks"}
              onClick={onToggleDescriptions}
              className={ACTION_CLASS}
            >
              {descriptionsOpen ? <ChevronsDownUp size={14} aria-hidden /> : <ChevronsUpDown size={14} aria-hidden />}
              <span className="hidden @min-[1100px]:inline">{descriptionsOpen ? "Collapse tasks" : "Expand tasks"}</span>
            </button>
          </>
        )}
        {canEdit && !personal && (
          <>
            <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
            <button type="button" aria-label="Schedule" title="Schedule" onClick={onSchedule} className={ACTION_CLASS}>
              <CalendarRange size={14} aria-hidden />
              <span className="hidden @min-[900px]:inline">Schedule</span>
            </button>
          </>
        )}
        {canEdit && (
          <>
            <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
            <button
              type="button"
              aria-label={canAddPhase ? "Add phase" : `Add phase. ${ADD_PHASE_NOTE}`}
              title={canAddPhase ? "Add phase" : ADD_PHASE_NOTE}
              onClick={onAddPhase}
              disabled={!canAddPhase}
              className={`${ACTION_CLASS} disabled:cursor-not-allowed disabled:opacity-40`}
            >
              <Plus size={14} aria-hidden />
              <span className="hidden @min-[900px]:inline">Add phase</span>
            </button>
          </>
        )}
      </div>
      {/* The collapsed view: everything above in one menu, shown only when the pill is hidden. */}
      <Menu
        label="Canvas actions"
        trigger={<Ellipsis size={14} aria-hidden />}
        items={items}
        className="hidden @max-[899px]:inline-flex size-7 items-center justify-center rounded-full border border-zinc-700 bg-zinc-950/60 text-zinc-400 transition-colors hover:text-zinc-200"
      />
    </>
  );
}
