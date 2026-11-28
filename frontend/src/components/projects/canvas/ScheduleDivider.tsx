import { useLayoutEffect, useRef, useState } from "react";

/**
 * Room the vertical divider takes between two phases on one line: the two canvas gaps (gap-6) less
 * its negative margins, plus its own 1px.
 */
const DIVIDER_SPAN = 24 + (1 - 24) + 24;

/**
 * True when the phase after the divider can't share the line with the one before it, judged from
 * their own sizes (so the divider's own shape doesn't feed back into the answer).
 */
function startsNewLine(el: HTMLElement): boolean {
  const prev = el.previousElementSibling as HTMLElement | null;
  const next = el.nextElementSibling as HTMLElement | null;
  const parent = el.parentElement;
  if (!prev || !next || !parent) return false;
  const contentRight = parent.clientWidth - parseFloat(getComputedStyle(parent).paddingRight || "0");
  return prev.offsetLeft + prev.offsetWidth + DIVIDER_SPAN + next.offsetWidth > contentRight;
}

/**
 * The line between scheduled and unscheduled phases on the canvas: a thin vertical rule in the gap
 * between them, as tall as the phases beside it, fading out at its top and bottom. Its negative
 * margins take it out of the spacing, so the two phases sit one ordinary gap apart.
 *
 * In rows, where phases wrap, an unscheduled phase that starts a new line gets a horizontal rule
 * across the gap between the lines instead, fading out at its ends. It is a line of its own with
 * one ordinary gap above and below, so it sits midway. (Negative margins can't pull the lines
 * closer here: a wrapped line never gets shorter than zero, so they would only push the rule up.)
 */
export function ScheduleDivider({ rows }: { rows: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [across, setAcross] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!rows || !el) {
      setAcross(false);
      return;
    }
    const measure = () => setAcross(startsNewLine(el));
    measure();
    const ro = new ResizeObserver(measure);
    for (const node of [el.parentElement, el.previousElementSibling, el.nextElementSibling]) if (node) ro.observe(node);
    return () => ro.disconnect();
  }, [rows]);

  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation={across ? "horizontal" : "vertical"}
      aria-label="Unscheduled phases"
      data-schedule-divider={across ? "horizontal" : "vertical"}
      className={
        across
          ? "h-px w-full shrink-0 basis-full bg-linear-to-r from-transparent via-zinc-600 to-transparent"
          : "-mx-3 min-h-24 w-px shrink-0 self-stretch bg-linear-to-b from-transparent via-zinc-600 to-transparent"
      }
    />
  );
}
