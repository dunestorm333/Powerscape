/*
 * axe-core for the jsdom accessibility suite. It runs the WCAG 2.x A and AA rules (plus 2.2 AA) and
 * reports each violation as one readable string per rule, so a failing `expect(...).toEqual([])`
 * shows the rule, what it asks for and the offending elements.
 *
 * jsdom has no layout or computed colours, so colour contrast is switched off here: it is checked by
 * hand in a real browser (see docs/accessibility-audit.md). Everything else axe checks on the DOM
 * alone: names, roles, ARIA attributes and their values, label associations, list and table
 * structure, duplicate ids and so on.
 */
import axe from "axe-core";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/**
 * A Radix modal hides the rest of the page with aria-hidden (`data-aria-hidden`) and puts tabbable
 * focus guards around it, which axe reports as focusable content inside aria-hidden. Neither can
 * actually take focus while the modal is open (its focus scope sends focus back inside), so those
 * nodes are dropped from that one rule; anything else aria-hidden and focusable still fails.
 */
const RADIX_MODAL_HIDING = /^<(span|div) [^>]*(data-radix-focus-guard|data-aria-hidden="true")/;

/** The axe violations under `root` (the whole document by default), one string per rule. */
export async function axeViolations(root: Element | Document = document): Promise<string[]> {
  const results = await axe.run(root as Element, {
    runOnly: { type: "tag", values: TAGS },
    rules: { "color-contrast": { enabled: false } },
    resultTypes: ["violations"],
  });
  return results.violations
    .map((v) => (v.id === "aria-hidden-focus" ? { ...v, nodes: v.nodes.filter((n) => !RADIX_MODAL_HIDING.test(n.html)) } : v))
    .filter((v) => v.nodes.length > 0)
    .map(
    (v) =>
      `${v.id}: ${v.help}\n` +
      v.nodes.map((n) => `  ${n.target.join(" ")}  ${n.html.replace(/\s+/g, " ").slice(0, 240)}`).join("\n"),
  );
}
