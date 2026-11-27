import { motion, useReducedMotion } from "motion/react";
import { Link2, Link2Off } from "lucide-react";
import { barSpring, crossFade } from "../../lib/animations";
import { PILL_ITEM } from "../shared/ui";

/**
 * The Chains toggle, the first item of a view's header actions pill: shows or hides the chains the
 * view draws (the links between projects on the roadmap, between phases and tasks on a board).
 * `what` names those links in its tooltip. It hides nothing else, so it isn't one of the filters.
 */
export function ChainsToggle({ hidden, onChange, what }: { hidden: boolean; onChange: (hidden: boolean) => void; what: string }) {
  const reduced = useReducedMotion() ?? false;
  return (
    <button
      type="button"
      aria-pressed={!hidden}
      data-chains-toggle
      title={hidden ? `Show the chains between ${what}` : `Hide the chains between ${what}`}
      onClick={() => onChange(!hidden)}
      className={`${PILL_ITEM} ${hidden ? "text-zinc-500 hover:text-zinc-200" : "bg-zinc-800 text-zinc-100"}`}
    >
      <motion.span
        key={String(hidden)}
        initial={{ opacity: 0, scale: reduced ? 1 : 0.7 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={reduced ? crossFade : barSpring}
        className="flex"
      >
        {hidden ? <Link2Off size={14} aria-hidden /> : <Link2 size={14} aria-hidden />}
      </motion.span>
      Chains
    </button>
  );
}
