import type { DueStatus, TaskDTO } from "@powerscape/shared";
import { CalendarClock, OctagonAlert, type LucideIcon } from "lucide-react";

/*
 * Due-status badges (§2.6). Each pairs a colour with an icon and a text label, so meaning never
 * rests on colour alone. Colours come from the themed palette (rose/amber, redefined for light
 * mode in index.css); indigo is avoided because the focus view remaps it to the project colour.
 */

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
