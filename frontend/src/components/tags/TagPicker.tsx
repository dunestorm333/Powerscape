import type { TagDTO } from "@powerscape/shared";
import { Check, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { errorMessage } from "../../api/client";
import { tagGradient } from "../../lib/tagStyle";
import { creatableName, filterTags, resolveTags, TAG_NAME_MAX, TAG_SWATCHES, toggleId } from "../../lib/tags";
import { useCreateTag, useTags } from "../../queries/useTags";
import { ESC_LOCAL } from "../shared/Menu";
import { TagChip } from "./TagChip";

export interface TagPickerProps {
  /** Selected tag ids. */
  value: number[];
  onChange: (tagIds: number[]) => void;
  /** Accessible label for the control. */
  label?: string;
}

/** Where a picker reads its tags from and creates new ones (task tags or project tags). */
export interface TagPickerBaseProps extends TagPickerProps {
  tags: readonly TagDTO[];
  create: {
    mutate: (input: { name: string; color: string }, options: { onSuccess: (tag: TagDTO) => void; onError: (err: unknown) => void }) => void;
    isPending: boolean;
  };
  /** Project tags only: the primary tag, marked on its chip. */
  primaryId?: number | null;
  /** Project tags only: shows a "make primary" crown on each chip. */
  onMakePrimary?: (tagId: number) => void;
  /** Shows the chips without the remove, edit or make-primary controls. */
  readOnly?: boolean;
}

/** Colour choice for a new tag: a radio group of swatches, each drawn as the gradient its tags wear. */
export function SwatchPicker({ value, onChange, label }: { value: string; onChange: (color: string) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {TAG_SWATCHES.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value.toLowerCase() === color}
          aria-label={color}
          onClick={() => onChange(color)}
          className="inline-flex size-5 items-center justify-center rounded-full ring-offset-1 ring-offset-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 aria-checked:ring-2 aria-checked:ring-zinc-200"
          style={{ backgroundColor: color, backgroundImage: tagGradient(color) }}
        />
      ))}
    </div>
  );
}

/**
 * Pick (and create) tags: the selected tags as removable chips, and a popover combobox with a
 * type-to-filter list of checkable tags. Arrow keys move, Enter/Space toggles, Esc closes.
 */
export function TagPicker(props: TagPickerProps): React.ReactElement {
  const { data: tags = [] } = useTags();
  const create = useCreateTag();
  return <TagPickerBase {...props} tags={tags} create={create} />;
}

/** The picker behind both the task and the project tag pickers; the caller supplies the tag source. */
export function TagPickerBase({ value, onChange, label = "Tags", tags, create, primaryId, onMakePrimary, readOnly }: TagPickerBaseProps): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [color, setColor] = useState<string>(TAG_SWATCHES[0]);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();

  const shown = filterTags(tags, query);
  const newName = creatableName(tags, query);
  // Options are the matching tags, then (if the text is new) the create row.
  const optionCount = shown.length + (newName ? 1 : 0);
  const selected = resolveTags(value, tags);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  function openPopover() {
    setQuery("");
    setActive(0);
    setError(null);
    setOpen(true);
    queueMicrotask(() => inputRef.current?.focus());
  }

  function closePopover() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function createTag(name: string) {
    setError(null);
    create.mutate(
      { name, color },
      {
        onSuccess: (tag: TagDTO) => {
          onChange(toggleId(value, tag.id));
          setQuery("");
          setActive(0);
        },
        onError: (err) => setError(errorMessage(err)),
      },
    );
  }

  function activate(index: number) {
    const tag = shown[index];
    if (tag) onChange(toggleId(value, tag.id));
    else if (newName && !create.isPending) createTag(newName);
  }

  function onKeyDown(e: KeyboardEvent) {
    const inInput = e.target === inputRef.current;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closePopover();
    } else if (!inInput) {
      return;
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (optionCount > 0) setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + optionCount) % optionCount);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (optionCount > 0) activate(Math.min(active, optionCount - 1));
    }
  }

  const optionId = (i: number) => `${listId}-opt-${i}`;
  const activeIndex = Math.min(active, Math.max(optionCount - 1, 0));

  return (
    <div ref={rootRef} className="relative" {...ESC_LOCAL}>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
        {selected.map((tag) => (
          <TagChip
            key={tag.id}
            tag={tag}
            primary={primaryId === undefined ? undefined : tag.id === primaryId}
            onMakePrimary={!readOnly && onMakePrimary && selected.length > 1 ? () => onMakePrimary(tag.id) : undefined}
            onRemove={readOnly ? undefined : () => onChange(value.filter((id) => id !== tag.id))}
          />
        ))}
        {readOnly && selected.length === 0 && <span className="text-xs text-zinc-500">None</span>}
        {!readOnly && <button
          ref={triggerRef}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? `${listId}-popover` : undefined}
          onClick={() => (open ? closePopover() : openPopover())}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-zinc-600 px-2 py-0.5 text-xs text-zinc-300 hover:border-zinc-400 hover:text-zinc-100"
        >
          <Plus size={12} aria-hidden /> {selected.length === 0 ? `Add ${label.toLowerCase()}` : "Edit"}
          <span className="sr-only"> ({label})</span>
        </button>}
      </div>

      {open && !readOnly && (
        <div
          id={`${listId}-popover`}
          onKeyDown={onKeyDown}
          // Tabbing out of the list closes it, as a click outside does. A blur with nowhere to go (a
          // click on the list's own padding) keeps it open.
          onBlur={(e) => {
            if (e.relatedTarget instanceof Node && !rootRef.current?.contains(e.relatedTarget)) setOpen(false);
          }}
          className="absolute left-0 z-30 mt-1 w-64 max-w-[calc(100vw-2rem)] space-y-2 rounded-lg border border-zinc-700 bg-zinc-900 p-2 shadow-xl"
        >
          <input
            ref={inputRef}
            role="combobox"
            aria-label={`Find or create a tag`}
            // The list is left out while there is nothing to list, and the box then controls nothing.
            aria-expanded={optionCount > 0}
            aria-controls={optionCount > 0 ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={optionCount > 0 ? optionId(activeIndex) : undefined}
            className="input"
            placeholder="Find or create a tag"
            maxLength={TAG_NAME_MAX + 10}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
          />
          {optionCount > 0 && <ul id={listId} role="listbox" aria-label={label} aria-multiselectable className="max-h-48 overflow-y-auto">
            {shown.map((tag, i) => {
              const checked = value.includes(tag.id);
              return (
                <li
                  key={tag.id}
                  id={optionId(i)}
                  role="option"
                  aria-selected={checked}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => onChange(toggleId(value, tag.id))}
                  onPointerMove={() => setActive(i)}
                  className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1 ${i === activeIndex ? "bg-zinc-800" : ""}`}
                >
                  <span
                    aria-hidden
                    className={`inline-flex size-4 shrink-0 items-center justify-center rounded border ${checked ? "border-indigo-400 bg-indigo-500 text-white" : "border-zinc-600"}`}
                  >
                    {checked && <Check size={12} />}
                  </span>
                  <TagChip tag={tag} />
                </li>
              );
            })}
            {newName && (
              <li
                id={optionId(shown.length)}
                role="option"
                aria-selected={false}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => activate(shown.length)}
                onPointerMove={() => setActive(shown.length)}
                className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-zinc-200 ${shown.length === activeIndex ? "bg-zinc-800" : ""}`}
              >
                <Plus size={14} aria-hidden /> <span className="truncate">Create tag '{newName}'</span>
              </li>
            )}
          </ul>}
          {optionCount === 0 && <p className="px-2 py-1 text-xs text-zinc-500">No tags yet. Type a name to create one.</p>}
          {newName && (
            <div className="space-y-1 px-1">
              <span className="text-xs text-zinc-500">Colour for the new tag</span>
              <SwatchPicker value={color} onChange={setColor} label="New tag colour" />
            </div>
          )}
          {error && (
            <p role="alert" className="px-1 text-xs text-rose-300">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export type { TagDTO };
