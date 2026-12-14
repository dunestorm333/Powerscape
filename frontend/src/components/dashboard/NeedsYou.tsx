import type { DashboardScope, DashboardTaskDTO } from "@powerscape/shared";
import { Link, useNavigate } from "@tanstack/react-router";
import { Ban, ChevronRight, Lock, Pin } from "lucide-react";
import { useState } from "react";
import { groupNeedsYou, NEEDS_YOU_HEADING } from "../../lib/dashboard";
import { PRIORITY_PILL, TASK_PRIORITY_LABEL } from "../../lib/priority";
import { useUiStore } from "../../stores/uiStore";
import { pinnedTaskRoute } from "../layout/PinnedTaskFlyout";
import { STATUS_STEP } from "../projects/StatusStepper";
import { TASK_STATUS_LABEL } from "../projects/TaskForm";
import { ReminderChip } from "../projects/TaskRow";
import { TagChip } from "../tags/TagChip";
import { DashboardCard, EmptyNote, ShowMore } from "./DashboardCard";

/** Rows shown before "Show all". */
export const NEEDS_YOU_COLLAPSED = 8;
/** Tag chips on a row before the rest fold into "+n". */
const TAGS_SHOWN = 2;

/** Opens a project's focus view on the roadmap, scrolled to a phase when one is given. */
export function useOpenProject() {
  const navigate = useNavigate();
  const setPhaseToFocus = useUiStore((s) => s.setPhaseToFocus);
  return (projectId: number, phaseId?: number | null) => {
    if (phaseId != null) setPhaseToFocus(phaseId);
    void navigate({ to: "/projects/$projectId", params: { projectId: String(projectId) } });
  };
}

/**
 * The tasks that need the viewer (or, in Workspace, anyone), grouped by why: Overdue, Due today,
 * High priority, In review, pinned ones first in each group. The list is cut to its first rows
 * with a "Show all" control; the server returns at most a fixed number, so anything past that is
 * only counted.
 */
export function NeedsYou({ tasks, total, scope }: { tasks: DashboardTaskDTO[]; total: number; scope: DashboardScope }) {
  const [expanded, setExpanded] = useState(false);
  const groups = groupNeedsYou(tasks, expanded ? Infinity : NEEDS_YOU_COLLAPSED);
  const shown = groups.reduce((n, g) => n + g.tasks.length, 0);
  // What "Show all" can still reveal, and what the server didn't send at all.
  const hiddenHere = tasks.length - shown;
  const notSent = Math.max(0, total - tasks.length);
  return (
    <DashboardCard
      title={scope === "mine" ? "Needs you" : "Needs attention"}
      aside={total > 0 ? <span className="text-xs text-zinc-500 tabular-nums">{total}</span> : undefined}
    >
      {groups.length === 0 ? (
        <EmptyNote>{scope === "mine" ? "Nothing needs you right now." : "Nothing needs attention right now."}</EmptyNote>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <div key={g.reason} data-needs-you-group={g.reason}>
              <h3 className="mb-1 text-xs font-medium text-zinc-500">{NEEDS_YOU_HEADING[g.reason]}</h3>
              <ul className="space-y-0.5">
                {g.tasks.map((t) => (
                  <li key={t.id}>
                    <NeedsYouRow task={t} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-baseline gap-x-2">
        {(hiddenHere > 0 || expanded) && <ShowMore hidden={hiddenHere + notSent} expanded={expanded} onToggle={() => setExpanded((e) => !e)} />}
        {expanded && notSent > 0 && <span className="text-xs text-zinc-500">and {notSent} more not listed here</span>}
        {!expanded && hiddenHere === 0 && notSent > 0 && <span className="mt-2 text-xs text-zinc-500">+{notSent} more not listed here</span>}
      </div>
    </DashboardCard>
  );
}

/** A blocker's name; one in a project the viewer can't see comes without a title. */
function blockerName(b: NonNullable<DashboardTaskDTO["blockedBy"]>[number]): string {
  return b.title || (b.kind === "task" ? "a task in another project" : "a phase in another project");
}

/**
 * One task: a click opens it in the task panel over Home, like a Pinned task in the sidebar; the
 * link still points at the task in its project, so a modified or middle click opens it there.
 */
function NeedsYouRow({ task }: { task: DashboardTaskDTO }) {
  const openFlyout = useUiStore((s) => s.openPinnedFlyout);
  const target = { id: task.id, projectId: task.projectId, isBacklog: false, isPersonal: false };
  const { icon: StatusIcon } = STATUS_STEP[task.status];
  const where = `${task.projectName} › ${task.phaseName}`;
  const blockers = task.blockedBy ?? [];
  const blockerNames = blockers.map(blockerName).join(", ");
  const moreTags = task.tags.length - TAGS_SHOWN;
  return (
    <Link
      {...pinnedTaskRoute(target)}
      data-needs-you-task={task.id}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        openFlyout(target);
      }}
      className="flex min-w-0 items-start gap-2 rounded-md px-2 py-1.5 hover:bg-zinc-800/70"
    >
      <span className="mt-0.5 shrink-0 text-zinc-400" title={TASK_STATUS_LABEL[task.status]}>
        <StatusIcon size={14} role="img" aria-label={TASK_STATUS_LABEL[task.status]} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          {task.isPinned && <Pin size={12} role="img" aria-label="Pinned" fill="currentColor" className="shrink-0 text-red-400" />}
          <span className="min-w-0 truncate text-sm text-zinc-100" title={task.title}>
            {task.title}
          </span>
          {task.phaseLocked && (
            <span className="shrink-0 text-zinc-500" title="Locked: its phase waits on an earlier phase">
              <Lock size={12} role="img" aria-label="Phase locked" />
            </span>
          )}
        </span>
        <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
          <span className="inline-flex max-w-full min-w-0 items-center gap-0.5" title={where}>
            <span className="min-w-0 truncate">{task.projectName}</span>
            <ChevronRight size={11} aria-hidden className="shrink-0" />
            <span className="min-w-0 truncate">{task.phaseName}</span>
          </span>
          {task.priority && (
            <span className={`shrink-0 rounded-full px-1.5 text-[10px] leading-4 font-semibold ${PRIORITY_PILL[task.priority]}`}>
              {TASK_PRIORITY_LABEL[task.priority]}
            </span>
          )}
          <ReminderChip task={task} />
          {blockers.length > 0 && (
            <span
              title={`Waits on ${blockerNames}`}
              className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-500/30 ring-inset"
            >
              <Ban size={11} aria-hidden className="shrink-0" />
              <span className="truncate">waits on {blockerName(blockers[0]!)}</span>
              {blockers.length > 1 && <span className="shrink-0">+{blockers.length - 1}</span>}
            </span>
          )}
          {task.tags.slice(0, TAGS_SHOWN).map((tag) => (
            <span key={tag.id} className="max-w-32 min-w-0" title={tag.name}>
              <TagChip tag={tag} />
            </span>
          ))}
          {moreTags > 0 && (
            <span className="shrink-0 text-zinc-400" title={task.tags.slice(TAGS_SHOWN).map((t) => t.name).join(", ")}>
              +{moreTags}
            </span>
          )}
        </span>
      </span>
    </Link>
  );
}
