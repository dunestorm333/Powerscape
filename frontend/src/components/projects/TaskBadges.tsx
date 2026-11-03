import { QUADRANT_LABELS, type DueStatus, type Quadrant, type TaskDTO } from "@powerscape/shared";
import { Ban, CalendarClock, Forward, Inbox, OctagonAlert, Zap, type LucideIcon } from "lucide-react";

/*
 * Quadrant and due-status badges (§2.6). Each pairs a colour with an icon and a text label, so meaning
 * never rests on colour alone. Colours come from the themed palette (rose/amber/sky/zinc,
 * redefined for light mode in index.css); indigo is avoided because the focus view remaps it to
 * the project colour.
 */

export const QUADRANT_STYLE: Record<Quadrant, { icon: LucideIcon; badge: string; target: string; short: string }> = {
  do: {
    icon: Zap,
    short: "Pin",
    badge: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
    target: "border-rose-500/40 bg-rose-500/10 text-rose-300",
  },
  backlog: {
    icon: Inbox,
    short: "Backlog",
    badge: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
    target: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  },
  delegate: {
    icon: Forward,
    short: "Delegate",
    badge: "bg-sky-500/15 text-sky-300 ring-sky-500/30",
    target: "border-sky-500/40 bg-sky-500/10 text-sky-300",
  },
  eliminate: {
    icon: Ban,
    short: "Eliminate",
    badge: "bg-zinc-500/15 text-zinc-300 ring-zinc-500/30",
    target: "border-zinc-500/40 bg-zinc-500/10 text-zinc-300",
  },
};

export function QuadrantBadge({ quadrant }: { quadrant: Quadrant }) {
  // A pinned task (Do) shows no label: the pin button and the sidebar's Pinned list already say so.
  if (quadrant === "do") return null;
  const style = QUADRANT_STYLE[quadrant];
  const Icon = style.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${style.badge}`}
      title={`Quadrant: ${QUADRANT_LABELS[quadrant]}`}
    >
      <Icon size={11} aria-hidden />
      {style.short}
    </span>
  );
}

const DUE_STYLE: Record<NonNullable<DueStatus>, { label: string; icon: LucideIcon; className: string }> = {
  due_today: { label: "Due today", icon: CalendarClock, className: "text-amber-300 bg-amber-500/15 ring-amber-500/30" },
  overdue: { label: "Overdue", icon: OctagonAlert, className: "text-rose-300 bg-rose-500/15 ring-rose-500/30" },
};

export const DUE_LABEL: Record<NonNullable<DueStatus>, string> = {
  due_today: DUE_STYLE.due_today.label,
  overdue: DUE_STYLE.overdue.label,
};

/** Due today (amber) or Overdue (red), with an icon and text; nothing for any other task. */
export function DueBadge({ task }: { task: Pick<TaskDTO, "dueStatus"> }) {
  if (!task.dueStatus) return null;
  const style = DUE_STYLE[task.dueStatus];
  const Icon = style.icon;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${style.className}`}>
      <Icon size={11} aria-hidden />
      {style.label}
    </span>
  );
}
