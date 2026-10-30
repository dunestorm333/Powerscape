import type { TagDTO } from "@powerscape/shared";
import { X } from "lucide-react";
import { contrastText } from "../../lib/color";

/**
 * A tag pill: solid tag colour with black or white text, whichever reads better. The name is
 * always shown, so colour is never the only signal. With `onRemove` it has a remove button.
 */
export function TagChip({ tag, onRemove }: { tag: TagDTO; onRemove?: () => void }) {
  const fg = contrastText(tag.color);
  return (
    <span
      className="inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs leading-snug font-medium"
      style={{ backgroundColor: tag.color, color: fg }}
    >
      <span className="truncate">{tag.name}</span>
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
