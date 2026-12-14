import { useEffect } from "react";

/** The CSS variable every phase on the canvas takes as its minimum height (PhaseLane). */
export const PHASE_HEIGHT_VAR = "--phase-h";

/**
 * The height every phase (and the vertical schedule divider) is at least: the tallest phase's, and
 * never under 18rem. In columns it is capped at the canvas's height, past which a phase scrolls.
 */
export function phaseHeight(rows: boolean): string {
  const tallest = `max(18rem, var(${PHASE_HEIGHT_VAR}, 0px))`;
  return rows ? tallest : `min(${tallest}, 100%)`;
}

/**
 * How tall a phase would be on its own: its fixed parts (header, add form) plus its body's padding
 * and content. The body grows to fill the phase (flex-1), so the stretch a shared minimum adds lands
 * in the body and never counts here; that keeps the measure from feeding on itself.
 */
function naturalHeight(section: HTMLElement): number {
  const body = section.querySelector<HTMLElement>(":scope > [data-phase-body]");
  const content = body?.querySelector<HTMLElement>(":scope > [data-phase-content]");
  if (!body || !content) return section.offsetHeight;
  const style = getComputedStyle(body);
  const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  return section.offsetHeight - body.offsetHeight + content.offsetHeight + padding;
}

/**
 * Every phase on the canvas is as tall as the tallest one, so short and empty phases read as the same
 * size as their neighbours, across wrapped lines and project boxes alike (which CSS alone can't
 * match). Measures each phase's natural height and sets the tallest on the scroller as
 * `--phase-h`; it re-measures as phases come, go or change size.
 */
export function useUniformPhaseHeight(scroller: HTMLElement | null) {
  useEffect(() => {
    if (!scroller) return;
    let frame = 0;
    let rebind = true;
    const resize = new ResizeObserver(() => schedule(false));
    const measure = () => {
      frame = 0;
      if (rebind) {
        rebind = false;
        resize.disconnect();
        scroller.querySelectorAll<HTMLElement>("[data-phase-col], [data-phase-content]").forEach((el) => resize.observe(el));
      }
      const sections = scroller.querySelectorAll<HTMLElement>("[data-phase-col]");
      let tallest = 0;
      sections.forEach((s) => (tallest = Math.max(tallest, naturalHeight(s))));
      const next = `${Math.ceil(tallest)}px`;
      if (scroller.style.getPropertyValue(PHASE_HEIGHT_VAR) !== next) scroller.style.setProperty(PHASE_HEIGHT_VAR, next);
    };
    function schedule(again: boolean) {
      rebind ||= again;
      if (!frame) frame = requestAnimationFrame(measure);
    }
    // Phases and cards come and go (filters, moves, adds): watch the new ones too, once a frame.
    const mutations = new MutationObserver(() => schedule(true));
    mutations.observe(scroller, { childList: true, subtree: true });
    schedule(true);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      scroller.style.removeProperty(PHASE_HEIGHT_VAR);
    };
  }, [scroller]);
}
