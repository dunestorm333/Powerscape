import type { TaskStatus } from "@powerscape/shared";
import { motion } from "motion/react";
import { useContext, useId } from "react";
import { barSpring } from "../../lib/animations";
import { useTags } from "../../queries/useTags";
import { hasActiveFilters, NO_FILTERS, toggleId, type CompletionFilter, type KanbanFilterState } from "../../lib/kanbanFilters";
import { Button } from "../shared/ui";
import { ASSIGN_DRAG_TYPE, CanvasContext } from "../projects/canvasContext";
import { TagChip } from "../tags/TagChip";

export type { TaskStatus };

const COMPLETION: { value: CompletionFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "done", label: "Done" },
];

/**
 * Filter bar for Kanban boards: Tags (any of the selected), Completion status and, when `members`
 * is given, Members. The personal board omits `members`.
 */
export function KanbanFilters({
  value,
  onChange,
  members,
}: {
  value: KanbanFilterState;
  onChange: (next: KanbanFilterState) => void;
  members?: { id: number; name: string }[];
}) {
  const { data: tags = [] } = useTags();
  const pillId = useId();
  // On the canvas, a chip can also be dragged onto a task to tag it or assign it.
  const canvas = useContext(CanvasContext);
  const dragProps = (what: "tag" | "member", id: number, label: string) =>
    canvas?.canEdit
      ? {
          draggable: true,
          onDragStart: (e: React.DragEvent) => {
            e.dataTransfer.effectAllowed = "copy";
            e.dataTransfer.setData(ASSIGN_DRAG_TYPE, `${what}:${id}`);
            e.dataTransfer.setData("text/plain", label);
            canvas.setDrag({ kind: "assign", what, id });
          },
          onDragEnd: canvas.endDrag,
        }
      : {};
  return (
    <div role="search" aria-label="Filter tasks" className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <div role="group" aria-label="Completion" className="inline-flex rounded-full border border-zinc-700 bg-zinc-950/60 p-1">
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

      {tags.length > 0 && (
        <div role="group" aria-label="Tags" className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-zinc-500">Tags</span>
          {tags.map((tag) => {
            const on = value.tagIds.includes(tag.id);
            return (
              <button
                key={tag.id}
                type="button"
                {...dragProps("tag", tag.id, tag.name)}
                aria-pressed={on}
                title={
                  on ? `Stop filtering by ${tag.name}` : `Show only tasks tagged ${tag.name}. Drag onto a task to tag it`
                }
                onClick={() => onChange({ ...value, tagIds: toggleId(value.tagIds, tag.id) })}
                className={`rounded-full outline-offset-2 focus-visible:outline-2 focus-visible:outline-indigo-400 ${on ? "ring-2 ring-indigo-400" : "opacity-70 hover:opacity-100"}`}
              >
                <TagChip tag={tag} />
              </button>
            );
          })}
        </div>
      )}

      {members && members.length > 0 && (
        <div role="group" aria-label="Members" className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-zinc-500">Members</span>
          {members.map((m) => {
            const on = value.memberIds.includes(m.id);
            return (
              <button
                key={m.id}
                type="button"
                {...dragProps("member", m.id, m.name)}
                aria-pressed={on}
                onClick={() => onChange({ ...value, memberIds: toggleId(value.memberIds, m.id) })}
                className={`rounded-full px-2 py-0.5 text-xs ${on ? "bg-indigo-500 text-white" : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"}`}
              >
                {m.name}
              </button>
            );
          })}
        </div>
      )}

      {hasActiveFilters(value) && (
        <Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => onChange(NO_FILTERS)}>
          Clear filters
        </Button>
      )}
    </div>
  );
}
