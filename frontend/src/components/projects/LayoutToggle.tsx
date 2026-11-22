import { Columns3, Rows3, WandSparkles } from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { LAYOUT_MODES, modeForKey, type LayoutMode } from "../../lib/phaseLayout";
import { PILL_ITEM } from "../shared/ui";

// Each option is named for the shape of its phases: Horizontal is wide rows, Vertical is tall columns.
const OPTIONS: Record<LayoutMode, { label: string; hint: string; icon: ReactNode }> = {
  auto: { label: "Auto", hint: "Auto: horizontal in a very wide window, vertical otherwise", icon: <WandSparkles size={14} aria-hidden /> },
  rows: { label: "Horizontal", hint: "Horizontal: phases as rows", icon: <Rows3 size={14} aria-hidden /> },
  columns: { label: "Vertical", hint: "Vertical: phases as columns", icon: <Columns3 size={14} aria-hidden /> },
};

/** The mode labels and icons, shared with the collapsed "…" menu that carries the same actions. */
export const LAYOUT_OPTIONS = OPTIONS;
export { LAYOUT_MODES };

/**
 * The phase canvas's layout choice (Auto / Horizontal / Vertical): a segmented radiogroup with a
 * roving tab stop, arrow keys moving (and selecting) between the three, and Home / End.
 */
export function LayoutToggle({ mode, onChange }: { mode: LayoutMode; onChange: (mode: LayoutMode) => void }) {
  const refs = useRef(new Map<LayoutMode, HTMLButtonElement>());

  function onKeyDown(e: KeyboardEvent) {
    const next = modeForKey(mode, e.key);
    if (!next) return;
    e.preventDefault();
    onChange(next);
    refs.current.get(next)?.focus();
  }

  return (
    <div role="radiogroup" aria-label="Phase layout" onKeyDown={onKeyDown} className="inline-flex shrink-0 items-center">
      {LAYOUT_MODES.map((m) => {
        const on = m === mode;
        return (
          <button
            key={m}
            ref={(el) => {
              if (el) refs.current.set(m, el);
              else refs.current.delete(m);
            }}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={OPTIONS[m].label}
            title={OPTIONS[m].hint}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(m)}
            className={`${PILL_ITEM} ${
              on ? "bg-zinc-800 text-zinc-100" : "text-zinc-500 hover:text-zinc-200"
            }`}
          >
            {OPTIONS[m].icon}
            <span className="hidden @min-[1100px]:inline">{OPTIONS[m].label}</span>
          </button>
        );
      })}
    </div>
  );
}
