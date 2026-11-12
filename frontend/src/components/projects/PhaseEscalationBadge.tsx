import type { PhaseEscalation } from "@powerscape/shared";
import { OctagonAlert, TriangleAlert } from "lucide-react";

/** Words for each escalation level (§2.4): the badge's text, never colour alone. */
export const ESCALATION_LABEL: Record<PhaseEscalation, string> = {
  on_track: "On track",
  behind: "Behind",
  overdue: "Overdue",
};

export const ESCALATION_HINT: Record<PhaseEscalation, string> = {
  on_track: "On track",
  behind: "Behind schedule: less is done than the share of the phase's dates already elapsed",
  overdue: "Overdue: the phase's end date has passed with tasks still open",
};

/**
 * A phase's escalation as an icon and text: amber "Behind", red "Overdue", nothing when on
 * track. Used on the phase column header of the project focus canvas.
 */
export function PhaseEscalationBadge({ level }: { level: PhaseEscalation }) {
  if (level === "on_track") return null;
  const overdue = level === "overdue";
  const Icon = overdue ? OctagonAlert : TriangleAlert;
  return (
    <span
      className={`inline-flex items-center gap-1 font-medium ${overdue ? "text-red-300" : "text-amber-300"}`}
      title={ESCALATION_HINT[level]}
    >
      <Icon size={12} aria-hidden /> {ESCALATION_LABEL[level]}
    </span>
  );
}
