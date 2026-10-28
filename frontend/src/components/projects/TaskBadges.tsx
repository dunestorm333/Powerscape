import { QUADRANT_LABELS, type Quadrant, type SlaStatus, type TaskDTO } from "@powerscape/shared";
import { Ban, CalendarClock, Check, Clock, Forward, OctagonAlert, TriangleAlert, X, Zap, type LucideIcon } from "lucide-react";
import { formatDate } from "../shared/ui";

/*
 * Quadrant and SLA badges (§2.6). Each pairs a colour with an icon and a text label, so meaning
 * never rests on colour alone. Colours come from the themed palette (rose/amber/sky/zinc,
 * redefined for light mode in index.css); indigo is avoided because the focus view remaps it to
 * the project colour.
 */

export const QUADRANT_STYLE: Record<Quadrant, { icon: LucideIcon; badge: string; target: string; short: string }> = {
  do: {
    icon: Zap,
    short: "Do",
    badge: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
    target: "border-rose-500/40 bg-rose-500/10 text-rose-300",
  },
  schedule: {
    icon: CalendarClock,
    short: "Schedule",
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

const SLA_STYLE: Record<SlaStatus, { label: string; icon: LucideIcon; className: string }> = {
  not_started: { label: "SLA waiting", icon: Clock, className: "text-zinc-400 bg-zinc-500/10" },
  on_track: { label: "On track", icon: Clock, className: "text-emerald-300 bg-emerald-500/10" },
  at_risk: { label: "At risk", icon: TriangleAlert, className: "text-amber-300 bg-amber-500/15" },
  breached: { label: "Breached", icon: OctagonAlert, className: "text-rose-300 bg-rose-500/15" },
  met: { label: "Met", icon: Check, className: "text-emerald-300 bg-emerald-500/10" },
  missed: { label: "Missed", icon: X, className: "text-rose-300 bg-rose-500/10" },
};

export const SLA_LABEL: Record<SlaStatus, string> = Object.fromEntries(
  Object.entries(SLA_STYLE).map(([k, v]) => [k, v.label]),
) as Record<SlaStatus, string>;

export function SlaBadge({ task }: { task: Pick<TaskDTO, "slaStatus" | "slaDueDate"> }) {
  const style = SLA_STYLE[task.slaStatus];
  const Icon = style.icon;
  const title =
    task.slaStatus === "not_started"
      ? "SLA clock hasn't started (phase waiting or not yet started)"
      : task.slaDueDate
        ? `SLA ${style.label.toLowerCase()} · due ${formatDate(task.slaDueDate)}`
        : `SLA ${style.label.toLowerCase()}`;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${style.className}`} title={title}>
      <Icon size={11} aria-hidden />
      <span className="sr-only">SLA </span>
      {style.label}
    </span>
  );
}
