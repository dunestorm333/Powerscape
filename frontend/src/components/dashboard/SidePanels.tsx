import { DASHBOARD_UPCOMING_WORKING_DAYS, type DashboardDTO, type DashboardProjectDTO, type DashboardUpcomingDTO } from "@powerscape/shared";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { plural, shortDate } from "../../lib/dashboard";
import { projectColor } from "../../lib/projectColor";
import { PhaseEscalationBadge } from "../projects/PhaseEscalationBadge";
import { DashboardCard, EmptyNote, ShowMore } from "./DashboardCard";
import { useOpenProject } from "./NeedsYou";

const PROJECTS_SHOWN = 6;
const UPCOMING_SHOWN = 6;
const PEOPLE_SHOWN = 6;

/** Each active project: its progress, worst escalation, current phase and planned end. A click opens it. */
export function PortfolioHealth({ projects }: { projects: DashboardProjectDTO[] }) {
  const [expanded, setExpanded] = useState(false);
  const openProject = useOpenProject();
  const shown = expanded ? projects : projects.slice(0, PROJECTS_SHOWN);
  return (
    <DashboardCard title="Portfolio health">
      {projects.length === 0 ? (
        <EmptyNote>No active projects.</EmptyNote>
      ) : (
        <ul className="space-y-1">
          {shown.map((p) => {
            const percent = p.progress.percent ?? 0;
            return (
              <li key={p.id}>
                <button
                  type="button"
                  data-portfolio-project={p.id}
                  onClick={() => openProject(p.id)}
                  className="block w-full min-w-0 rounded-md px-2 py-1.5 text-left hover:bg-zinc-800/70"
                >
                  <span className="flex min-w-0 items-center gap-2 text-sm">
                    <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: projectColor(p) }} />
                    <span className="min-w-0 flex-1 truncate text-zinc-100" title={p.name}>
                      {p.name}
                    </span>
                    <span className="shrink-0 text-xs">
                      <PhaseEscalationBadge level={p.escalation} />
                    </span>
                  </span>
                  <span
                    className="mt-1 block h-1.5 overflow-hidden rounded-full bg-zinc-800"
                    role="img"
                    aria-label={p.progress.percent === null ? `${p.name}: no tasks yet` : `${p.name}: ${percent}% done`}
                  >
                    <span className="block h-full rounded-full" style={{ width: `${percent}%`, backgroundColor: projectColor(p) }} />
                  </span>
                  <span className="mt-1 flex min-w-0 items-center gap-2 text-xs text-zinc-500">
                    <span className="min-w-0 flex-1 truncate" title={p.currentPhase?.name}>
                      {p.currentPhase ? p.currentPhase.name : "No current phase"}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {p.progress.percent === null ? "" : `${percent}%`}
                      {p.endDate ? ` · ends ${shortDate(p.endDate)}` : ""}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <ShowMore hidden={projects.length - shown.length} expanded={expanded} onToggle={() => setExpanded((e) => !e)} />
    </DashboardCard>
  );
}

const UPCOMING_LABEL: Record<DashboardUpcomingDTO["kind"], string> = {
  phase_start: "Phase starts",
  phase_end: "Phase ends",
  project_start: "Project starts",
  project_end: "Project ends",
};

/** Phases and projects starting or ending soon, by date. A click opens the project at that phase. */
export function Upcoming({ upcoming }: { upcoming: DashboardUpcomingDTO[] }) {
  const [expanded, setExpanded] = useState(false);
  const openProject = useOpenProject();
  const shown = expanded ? upcoming : upcoming.slice(0, UPCOMING_SHOWN);
  return (
    <DashboardCard title="Upcoming">
      {upcoming.length === 0 ? (
        <EmptyNote>Nothing starts or ends in the next {plural(DASHBOARD_UPCOMING_WORKING_DAYS, "working day")}.</EmptyNote>
      ) : (
        <ul className="space-y-0.5">
          {shown.map((u, i) => {
            const name = u.phaseName ? `${u.projectName} › ${u.phaseName}` : u.projectName;
            return (
              <li key={`${u.kind}:${u.projectId}:${u.phaseId ?? ""}:${i}`}>
                <button
                  type="button"
                  onClick={() => openProject(u.projectId, u.phaseId)}
                  className="flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-zinc-800/70"
                >
                  <span className="w-12 shrink-0 text-xs text-zinc-400 tabular-nums">{shortDate(u.date)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-zinc-500">{UPCOMING_LABEL[u.kind]}</span>
                    <span className="flex min-w-0 items-center gap-0.5 text-sm text-zinc-200" title={name}>
                      <span className="min-w-0 truncate">{u.projectName}</span>
                      {u.phaseName && (
                        <>
                          <ChevronRight size={12} aria-hidden className="shrink-0 text-zinc-500" />
                          <span className="min-w-0 truncate">{u.phaseName}</span>
                        </>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <ShowMore hidden={upcoming.length - shown.length} expanded={expanded} onToggle={() => setExpanded((e) => !e)} />
    </DashboardCard>
  );
}

/** Open tasks per person against the team's average, for admins; links to the Team page. */
export function TeamLoad({ teamLoad }: { teamLoad: NonNullable<DashboardDTO["teamLoad"]> }) {
  const [expanded, setExpanded] = useState(false);
  const { people, averageOpen } = teamLoad;
  const shown = expanded ? people : people.slice(0, PEOPLE_SHOWN);
  const max = Math.max(1, averageOpen, ...people.map((p) => p.openTasks));
  return (
    <DashboardCard
      title="Team load"
      aside={
        <Link to="/team" className="rounded-md px-1.5 py-0.5 text-xs font-medium text-indigo-300 hover:bg-zinc-800 hover:text-indigo-200">
          Team →
        </Link>
      }
    >
      {people.length === 0 ? (
        <EmptyNote>No one has open tasks.</EmptyNote>
      ) : (
        <>
          <p className="mb-2 text-xs text-zinc-500">Average {Math.round(averageOpen * 10) / 10} open per person</p>
          <ul className="space-y-1.5">
            {shown.map((p) => (
              <li key={p.userId} className="text-xs" data-team-load-person={p.userId}>
                <div className="flex min-w-0 items-baseline justify-between gap-2 text-zinc-300">
                  <span className="min-w-0 truncate" title={p.displayName}>
                    {p.displayName}
                  </span>
                  <span className="shrink-0 tabular-nums text-zinc-400">
                    {p.openTasks} open
                    {p.overdueTasks > 0 && <span className="text-rose-300"> · {p.overdueTasks} overdue</span>}
                  </span>
                </div>
                <div
                  className="relative mt-0.5 h-1.5 overflow-hidden rounded-full bg-zinc-800"
                  role="img"
                  aria-label={`${p.displayName}: ${plural(p.openTasks, "open task")}`}
                >
                  <div
                    className={`h-full rounded-full ${p.openTasks > averageOpen ? "bg-amber-400" : "bg-indigo-400"}`}
                    style={{ width: `${(p.openTasks / max) * 100}%` }}
                  />
                  <div aria-hidden className="absolute inset-y-0 w-px bg-zinc-300/70" style={{ left: `${(averageOpen / max) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <ShowMore hidden={people.length - shown.length} expanded={expanded} onToggle={() => setExpanded((e) => !e)} />
    </DashboardCard>
  );
}
