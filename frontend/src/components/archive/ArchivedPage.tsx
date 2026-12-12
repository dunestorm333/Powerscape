import type { ArchivedPhaseDTO, ArchivedProjectDTO, ArchivedTaskDTO } from "@powerscape/shared";
import { PageIsland } from "../shared/PageIsland";
import { projectColor } from "../../lib/projectColor";
import { ArchiveRestore, Trash2 } from "lucide-react";
import { useState } from "react";
import { errorMessage } from "../../api/client";
import {
  useArchive,
  useDeleteArchivedPhase,
  useDeleteArchivedProject,
  useDeleteArchivedTask,
  useRestorePhase,
  useRestoreProject,
  useRestoreTask,
} from "../../queries/useArchive";
import { useUiStore } from "../../stores/uiStore";
import { TASK_STATUS_LABEL } from "../projects/TaskForm";
import { Button, ConfirmDialog, ErrorText } from "../shared/ui";

const archivedOn = (iso: string) => `Archived ${new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`;

/** Where a task lived: its project and phase, or the board or backlog it was on. */
function taskPlace(t: ArchivedTaskDTO): string {
  if (t.isBacklog) return "Backlog";
  if (t.isPersonal) return "Personal Board";
  return `${t.projectName} / ${t.phaseName}`;
}

/** Where a phase lived: its project, Personal Board or the Team Board, with its dates when it had them. */
function phasePlace(p: ArchivedPhaseDTO): string {
  const place = p.place === "board" ? "Personal Board" : p.place === "team-board" ? "Team Board" : p.projectName;
  const fmt = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  if (p.place === "roadmap" && p.startDate === null) return `${place} · Unscheduled`;
  return p.startDate && p.endDate ? `${place} · ${fmt(p.startDate)} – ${fmt(p.endDate)}` : place;
}

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold tracking-wide text-zinc-400 uppercase">
        {title}
        <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-xs font-medium text-zinc-300 normal-case tabular-nums">{count}</span>
      </h2>
      {children}
    </section>
  );
}

function Row({ children, actions }: { children: React.ReactNode; actions: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3">
      <div className="min-w-0 flex-1">{children}</div>
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </li>
  );
}

/**
 * The Archived page at /archived: archived projects, phases and tasks. Each can be restored, or
 * deleted for good (after a confirmation that says it can't be undone). Restore is for anyone who
 * can edit the item (a project's admins for a project); deleting for good is for workspace admins
 * and the Global Admin (and, on the Personal Board, its owner). A phase stands for the tasks archived with it; a
 * task archived on its own before its phase waits for the phase to be restored first.
 */
export function ArchivedPage() {
  const { data, isPending, error } = useArchive();
  const toast = useUiStore((s) => s.toast);
  const restoreTask = useRestoreTask();
  const deleteTask = useDeleteArchivedTask();
  const restoreProject = useRestoreProject();
  const deleteProject = useDeleteArchivedProject();
  const restorePhase = useRestorePhase();
  const deletePhase = useDeleteArchivedPhase();
  const fail = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });

  function restoreP(p: ArchivedProjectDTO) {
    restoreProject.mutate(p.id, { onSuccess: () => toast({ message: `Restored ${p.name}` }), onError: fail });
  }
  function deleteP(p: ArchivedProjectDTO) {
    deleteProject.mutate(p.id, { onSuccess: () => toast({ message: `Deleted ${p.name}` }), onError: fail, onSettled: () => setPending(null) });
  }
  function restorePh(p: ArchivedPhaseDTO) {
    restorePhase.mutate(p.id, { onSuccess: () => toast({ message: `Restored phase ${p.name}` }), onError: fail });
  }
  function deletePh(p: ArchivedPhaseDTO) {
    deletePhase.mutate(p.id, { onSuccess: () => toast({ message: `Deleted phase ${p.name}` }), onError: fail, onSettled: () => setPending(null) });
  }
  function restoreT(t: ArchivedTaskDTO) {
    restoreTask.mutate(t.id, { onSuccess: () => toast({ message: `Restored “${t.title}”` }), onError: fail });
  }
  function deleteT(t: ArchivedTaskDTO) {
    deleteTask.mutate(t.id, { onSuccess: () => toast({ message: `Deleted “${t.title}”` }), onError: fail, onSettled: () => setPending(null) });
  }

  // `window.confirm` is suppressed in embedded browsers, which would make Delete permanently do nothing.
  const [pending, setPending] = useState<{ project: ArchivedProjectDTO } | { phase: ArchivedPhaseDTO } | { task: ArchivedTaskDTO } | null>(null);
  const pendingText = (() => {
    if (!pending) return { title: "", message: "" };
    if ("project" in pending) {
      const p = pending.project;
      const tasks = p.taskCount === 0 ? "" : ` and its ${p.taskCount} task${p.taskCount === 1 ? "" : "s"}`;
      return { title: `Delete ${p.name} permanently?`, message: `${p.name}${tasks} will be deleted. This cannot be undone.` };
    }
    if ("phase" in pending) {
      const p = pending.phase;
      const tasks = p.taskCount === 0 ? "" : ` and its ${p.taskCount} task${p.taskCount === 1 ? "" : "s"}`;
      return { title: `Delete phase ${p.name} permanently?`, message: `The phase ${p.name}${tasks} will be deleted. This cannot be undone.` };
    }
    const t = pending.task;
    const kids = t.subtaskCount === 0 ? "" : ` and its ${t.subtaskCount} sub-task${t.subtaskCount === 1 ? "" : "s"}`;
    return { title: "Delete this task permanently?", message: `“${t.title}”${kids} will be deleted. This cannot be undone.` };
  })();

  return (
    <PageIsland>
      <div className="mx-auto max-w-4xl p-6">
        <h1 className="text-lg font-semibold text-zinc-100">Archived</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Restore or permanently delete archived projects, phases and tasks.
        </p>
        <div aria-live="polite">
          {isPending ? (
            <p className="mt-5 text-sm text-zinc-500">Loading archive…</p>
          ) : error ? (
            <div className="mt-5">
              <ErrorText error={error} />
            </div>
          ) : data.projects.length === 0 && data.phases.length === 0 && data.tasks.length === 0 ? (
            <p className="mt-5 text-sm text-zinc-500">Nothing is archived.</p>
          ) : (
            <>
              {data.projects.length > 0 && (
                <Section title="Projects" count={data.projects.length}>
                  <ul className="space-y-2">
                    {data.projects.map((p) => (
                      <Row
                        key={p.id}
                        actions={
                          p.canManage ? (
                            <>
                              <Button onClick={() => restoreP(p)} disabled={restoreProject.isPending}>
                                <ArchiveRestore size={14} aria-hidden /> Restore
                              </Button>
                              {p.canDelete && (
                                <Button variant="danger" onClick={() => setPending({ project: p })}>
                                  <Trash2 size={14} aria-hidden /> Delete permanently
                                </Button>
                              )}
                            </>
                          ) : (
                            <span className="text-xs text-zinc-500">Only a project admin can restore it</span>
                          )
                        }
                      >
                        <div className="flex items-center gap-2">
                          <span className="size-2.5 shrink-0 rounded-full" style={{ background: projectColor(p) }} aria-hidden />
                          <span className="truncate font-medium text-zinc-100">{p.name}</span>
                        </div>
                        <div className="mt-0.5 text-xs text-zinc-500">
                          {archivedOn(p.archivedAt)} · {p.taskCount} task{p.taskCount === 1 ? "" : "s"}
                        </div>
                      </Row>
                    ))}
                  </ul>
                </Section>
              )}
              {data.phases.length > 0 && (
                <Section title="Phases" count={data.phases.length}>
                  <ul className="space-y-2">
                    {data.phases.map((p) => (
                      <Row
                        key={p.id}
                        actions={
                          p.canRestore ? (
                            <>
                              <Button onClick={() => restorePh(p)} disabled={restorePhase.isPending}>
                                <ArchiveRestore size={14} aria-hidden /> Restore
                              </Button>
                              {p.canDelete && (
                                <Button variant="danger" onClick={() => setPending({ phase: p })}>
                                  <Trash2 size={14} aria-hidden /> Delete permanently
                                </Button>
                              )}
                            </>
                          ) : (
                            <span className="text-xs text-zinc-500">Only an editor of the project can restore it</span>
                          )
                        }
                      >
                        <div className="truncate font-medium text-zinc-100">{p.name}</div>
                        <div className="mt-0.5 truncate text-xs text-zinc-500">
                          {phasePlace(p)} · {p.taskCount} task{p.taskCount === 1 ? "" : "s"} · {archivedOn(p.archivedAt)}
                        </div>
                      </Row>
                    ))}
                  </ul>
                </Section>
              )}
              {data.tasks.length > 0 && (
                <Section title="Tasks" count={data.tasks.length}>
                  <ul className="space-y-2">
                    {data.tasks.map((t) => (
                      <Row
                        key={t.id}
                        actions={
                          <>
                            {t.phaseArchived ? (
                              // Its phase was archived after it: the task has nowhere to go back to yet.
                              <span className="text-xs text-zinc-500">Restore its phase first</span>
                            ) : (
                              <Button onClick={() => restoreT(t)} disabled={restoreTask.isPending}>
                                <ArchiveRestore size={14} aria-hidden /> Restore
                              </Button>
                            )}
                            {t.canDelete && (
                              <Button variant="danger" onClick={() => setPending({ task: t })}>
                                <Trash2 size={14} aria-hidden /> Delete permanently
                              </Button>
                            )}
                          </>
                        }
                      >
                        <div className="truncate font-medium text-zinc-100">{t.title}</div>
                        <div className="mt-0.5 truncate text-xs text-zinc-500">
                          {taskPlace(t)}
                          {t.parentTitle !== null && ` · Sub-task of “${t.parentTitle}”`} · {TASK_STATUS_LABEL[t.status]}
                          {t.subtaskCount > 0 && ` · ${t.subtaskCount} sub-task${t.subtaskCount === 1 ? "" : "s"}`}
                          {t.ownerName && ` · ${t.ownerName}`} · {archivedOn(t.archivedAt)}
                        </div>
                      </Row>
                    ))}
                  </ul>
                </Section>
              )}
            </>
          )}
        </div>
        <ConfirmDialog
          open={pending !== null}
          title={pendingText.title}
          message={pendingText.message}
          confirmLabel="Delete permanently"
          danger
          busy={deleteProject.isPending || deletePhase.isPending || deleteTask.isPending}
          onConfirm={() => {
            if (!pending) return;
            if ("project" in pending) deleteP(pending.project);
            else if ("phase" in pending) deletePh(pending.phase);
            else deleteT(pending.task);
          }}
          onCancel={() => setPending(null)}
        />
      </div>
    </PageIsland>
  );
}
