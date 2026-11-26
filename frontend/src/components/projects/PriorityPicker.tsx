import type { TaskPriority } from "@powerscape/shared";
import { Check, ChevronDown, Flag } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { crossFade, pageIn } from "../../lib/animations";
import { PRIORITIES_HIGH_FIRST, PRIORITY_COLOR, PRIORITY_PILL, TASK_PRIORITY_LABEL } from "../../lib/priority";
import { Menu, type MenuEntry } from "../shared/Menu";

/** A level's colour dot in the menu, or a tick in that colour for the current one. */
function MenuMark({ color, current }: { color: string | null; current: boolean }) {
  if (current) return <Check size={14} aria-hidden style={color ? { color } : undefined} />;
  return <span aria-hidden className="inline-block size-2.5 rounded-full border border-zinc-600" style={color ? { backgroundColor: color, borderColor: color } : undefined} />;
}

/**
 * A top-level task's priority as a dropdown, in the status slider's track. The large size shows the
 * level as a filled pill in its colour (Low green, Medium amber, High red); the card size shows just
 * the flag in that colour. A quiet flag shows when there is none. Its menu offers the three levels and
 * "No priority". Read-only, it shows the level alone, and nothing when there is none.
 */
export function PriorityPicker({
  priority,
  onChange,
  disabled = false,
  label = "Priority",
  size = "md",
}: {
  priority: TaskPriority | null;
  onChange: (priority: TaskPriority | null) => void;
  disabled?: boolean;
  /** Accessible name of the trigger; the current level is added to it. */
  label?: string;
  /** "lg" sits beside the task sheet's big status slider. */
  size?: "md" | "lg";
}) {
  const reduced = useReducedMotion() ?? false;
  const lg = size === "lg";
  const name = priority ? TASK_PRIORITY_LABEL[priority] : "No priority";
  const track = `inline-flex shrink-0 items-center rounded-full border border-zinc-700 bg-zinc-950/60 ${lg ? "p-1" : "p-0.5"}`;
  const pill = (
    <motion.span
      key={priority ?? "none"}
      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={reduced ? crossFade : pageIn}
      title={priority ? `${name} priority` : "Set a priority"}
      data-priority={priority ?? "none"}
      style={!lg && priority ? { color: PRIORITY_COLOR[priority] } : undefined}
      className={`flex items-center gap-1 rounded-full font-medium whitespace-nowrap ${lg ? "h-8 px-3 text-sm" : "h-6 px-2 text-xs"} ${
        lg ? (priority ? PRIORITY_PILL[priority] : "text-zinc-500 hover:text-zinc-200") : priority ? "" : "text-zinc-500 hover:text-zinc-200"
      }`}
    >
      <Flag size={lg ? 14 : 12} aria-hidden fill={priority ? "currentColor" : "none"} />
      {priority && lg && <span>{name}</span>}
      {!disabled && <ChevronDown size={lg ? 14 : 12} aria-hidden className="opacity-70" />}
    </motion.span>
  );

  if (disabled) {
    if (!priority) return null;
    return (
      <span className={track} role="img" aria-label={`${label}: ${name}`}>
        {pill}
      </span>
    );
  }

  const items: MenuEntry[] = [
    ...PRIORITIES_HIGH_FIRST.map((p) => ({
      label: TASK_PRIORITY_LABEL[p],
      icon: <MenuMark color={PRIORITY_COLOR[p]} current={p === priority} />,
      onSelect: () => p !== priority && onChange(p),
    })),
    "separator" as const,
    { label: "No priority", icon: <MenuMark color={null} current={priority === null} />, onSelect: () => priority !== null && onChange(null) },
  ];

  return <Menu label={`${label}: ${name}`} trigger={pill} items={items} className={`${track} cursor-pointer`} />;
}
