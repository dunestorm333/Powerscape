import type { DashboardMovedDTO } from "@powerscape/shared";
import { DASHBOARD_MOVED_DAYS } from "@powerscape/shared";
import { CalendarClock, CalendarX2, CornerDownRight, OctagonAlert, LockOpen, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { plural } from "../../lib/dashboard";
import { DashboardCard, EmptyNote, ShowMore } from "./DashboardCard";
import { useOpenProject } from "./NeedsYou";

const SHOWN = 6;

const KIND: Record<DashboardMovedDTO["kind"], { icon: LucideIcon; className: string }> = {
  project_delayed: { icon: CalendarClock, className: "text-amber-300" },
  phase_unblocked: { icon: LockOpen, className: "text-emerald-300" },
  project_schedule_conflict: { icon: CalendarX2, className: "text-rose-300" },
  phase_overdue: { icon: OctagonAlert, className: "text-rose-300" },
};

/** "14 Dec, 09:30" for a timestamp, in the viewer's own time zone. */
function when(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/**
 * Recent schedule news, newest first: delays (with the projects they shifted, indented under
 * them), unblocked and overdue phases and schedule conflicts. An item with a project opens it.
 */
export function WhatMoved({ moved }: { moved: DashboardMovedDTO[] }) {
  const [expanded, setExpanded] = useState(false);
  const openProject = useOpenProject();
  const shown = expanded ? moved : moved.slice(0, SHOWN);
  return (
    <DashboardCard title="What moved">
      {moved.length === 0 ? (
        <EmptyNote>Nothing moved in the last {plural(DASHBOARD_MOVED_DAYS, "day")}.</EmptyNote>
      ) : (
        <ul className="space-y-1">
          {shown.map((item, i) => {
            const { icon: Icon, className } = KIND[item.kind];
            // The server lists the delayed project among those it shifted; only the others go underneath.
            const shifted = item.shifted.filter((s) => s.projectId !== item.projectId);
            const body = (
              <>
                <Icon size={14} aria-hidden className={`mt-0.5 shrink-0 ${className}`} />
                <span className="min-w-0 flex-1 text-sm wrap-anywhere text-zinc-200">{item.text}</span>
                <time dateTime={item.at} className="shrink-0 text-xs text-zinc-500 tabular-nums">
                  {when(item.at)}
                </time>
              </>
            );
            return (
              <li key={`${item.kind}:${item.at}:${i}`} data-moved-item>
                {item.projectId !== null ? (
                  <button
                    type="button"
                    onClick={() => openProject(item.projectId!, item.phaseId)}
                    className="flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-zinc-800/70"
                  >
                    {body}
                  </button>
                ) : (
                  <div className="flex min-w-0 items-start gap-2 px-2 py-1.5">{body}</div>
                )}
                {shifted.length > 0 && (
                  <ul className="ml-6 space-y-0.5" aria-label="Shifted with it">
                    {shifted.map((s) => (
                      <li key={s.projectId}>
                        <button
                          type="button"
                          data-shifted-project={s.projectId}
                          onClick={() => openProject(s.projectId)}
                          className="flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-0.5 text-left text-xs text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                        >
                          <CornerDownRight size={12} aria-hidden className="shrink-0 text-zinc-600" />
                          <span className="min-w-0 truncate" title={s.projectName}>
                            {s.projectName}
                          </span>
                          <span className="shrink-0 tabular-nums text-amber-300">
                            {s.days > 0 ? "+" : ""}
                            {plural(s.days, "working day")}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ShowMore hidden={moved.length - shown.length} expanded={expanded} onToggle={() => setExpanded((e) => !e)} />
    </DashboardCard>
  );
}
