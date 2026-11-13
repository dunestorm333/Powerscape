import { UNREAD_DOT_CLASSES, unreadDotTone, type UnreadDotTone } from "../../lib/unreadDot";

/**
 * The small dot (6 px) before a card's or sub-task row's title while it has comments you haven't
 * read (Phase 6.17). Labelled "Unread comments" for screen readers and as a tooltip, so it never
 * relies on colour alone. `surround` is the colour around it (the project's colour, or the user's
 * accent on My board): a red one swaps the dot to the theme's ink with a red ring.
 */
export function UnreadDot({ surround, tone, className = "" }: { surround?: string | null; tone?: UnreadDotTone; className?: string }) {
  const t = tone ?? unreadDotTone(surround);
  return (
    <span
      role="img"
      aria-label="Unread comments"
      title="Unread comments"
      data-unread-dot={t}
      className={`inline-block size-1.5 shrink-0 rounded-full ring-2 ${UNREAD_DOT_CLASSES[t]} ${className}`}
    />
  );
}
