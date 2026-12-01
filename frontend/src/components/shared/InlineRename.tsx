import { useRef, useState } from "react";
import { ESC_LOCAL } from "./Menu";

/**
 * A title edited in place: the text field that stands in for a phase's or a task's title while it
 * is renamed (the "Rename" menu item, or double-clicking a phase's name). It opens focused with the
 * whole title selected, so typing replaces it. Enter or clicking away saves; Esc puts the title back.
 * A blank title is refused the same way: nothing is saved and the old title stays, since a phase or
 * task always needs a name. Saving the unchanged title isn't a change, so it is skipped too.
 *
 * Esc is the field's own (ESC_LOCAL), so it doesn't also close the panel or dialog around it. The
 * global shortcuts already ignore keys typed into a field.
 */
export function InlineRename({
  value,
  label,
  maxLength,
  className,
  onSave,
  onDone,
}: {
  /** The current title, which the field starts with and returns to on Esc. */
  value: string;
  /** The field's accessible name, e.g. "Phase name". */
  label: string;
  /** The longest title the API takes (phases 200, tasks 300). */
  maxLength: number;
  className?: string;
  /** Called with the trimmed new title, only when it is non-blank and differs from `value`. */
  onSave: (next: string) => void;
  /** Called once the field closes, whether it saved or not. */
  onDone: () => void;
}) {
  const [draft, setDraft] = useState(value);
  // Enter or Esc closes the field, and a field that goes away can still report a blur; the
  // first way out wins, so the title isn't saved twice (or saved after Esc).
  const closed = useRef(false);

  function finish(save: boolean) {
    if (closed.current) return;
    closed.current = true;
    const next = draft.trim();
    if (save && next && next !== value) onSave(next);
    onDone();
  }

  return (
    <input
      autoFocus
      {...ESC_LOCAL}
      aria-label={label}
      className={className}
      maxLength={maxLength}
      value={draft}
      // Selected as it opens, as a file is renamed: typing replaces the title, an arrow key keeps it.
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(false);
        }
      }}
      // Clicks stay in the field, and selected text can't be dragged out of it: a drag starting here
      // would bubble to a draggable card around it and move the card.
      onClick={(e) => e.stopPropagation()}
      onDragStart={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    />
  );
}
