import type { TagDTO } from "@powerscape/shared";
import { Crown, X } from "lucide-react";
import { contrastText } from "../../lib/color";

/**
 * A tag pill: solid tag colour with black or white text, whichever reads better. The name is
 * always shown, so colour is never the only signal. With `onRemove` it has a remove button.
 */
export function TagChip({
  tag,
  onRemove,
  primary,
  onMakePrimary,
  muted,
}: {
  tag: TagDTO;
  /** Greyed out: a tag that is kept but has no effect (a sub-task's), with a dot of its colour. */
  muted?: boolean;
  onRemove?: () => void;
  /** Marks the chip as a project's primary tag (a filled crown). */
  primary?: boolean;
  /** Shows a "make primary" crown button (project tags, for someone who can edit). */
  onMakePrimary?: () => void;
}) {
  const fg = contrastText(tag.color);
  if (muted) {
    return (
      <span className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border border-zinc-700 bg-zinc-800/60 px-2 py-0.5 text-xs leading-snug font-medium text-zinc-500">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full opacity-50" style={{ backgroundColor: tag.color }} />
        <span className="truncate">{tag.name}</span>
      </span>
    );
  }
  return (
    <span
      className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs leading-snug font-medium"
      style={{ backgroundColor: tag.color, color: fg }}
    >
      {primary && !onMakePrimary && <Crown size={11} fill="currentColor" aria-label="Primary tag" role="img" className="shrink-0" />}
      <span className="truncate">{tag.name}</span>
      {onMakePrimary && (
        <button
          type="button"
          aria-label={primary ? `${tag.name} is the primary tag` : `Make ${tag.name} the primary tag`}
          aria-pressed={primary}
          title={primary ? "Primary tag (sets the project colour)" : "Make primary tag"}
          disabled={primary}
          onClick={onMakePrimary}
          className="inline-flex size-4 shrink-0 items-center justify-center rounded-full enabled:hover:bg-black/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-current"
        >
          <Crown size={11} fill={primary ? "currentColor" : "none"} aria-hidden />
        </button>
      )}
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove tag ${tag.name}`}
          onClick={onRemove}
          className="-mr-1 inline-flex size-4 shrink-0 items-center justify-center rounded-full hover:bg-black/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-current"
        >
          <X size={11} aria-hidden />
        </button>
      )}
    </span>
  );
}
