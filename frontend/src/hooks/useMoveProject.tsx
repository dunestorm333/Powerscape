import { useMutation } from "@tanstack/react-query";
import type { ISODate, MoveResultDTO, ProjectDTO } from "@powerscape/shared";
import { AlertTriangle, ArrowRight, Link2, Pin } from "lucide-react";
import { useState } from "react";
import { ApiError, errorMessage } from "../api/client";
import { endpoints } from "../api/endpoints";
import { Button, ErrorText, formatDate, Modal } from "../components/shared/ui";
import { useApplyDateChanges, useProjects, useUndo } from "../queries/useProjects";
import { useUsers } from "../queries/useTeam";
import { canReschedule, moveRefusedMessage } from "../lib/reschedule";
import { useUiStore } from "../stores/uiStore";

export interface PendingMove {
  projectId: number;
  startDate: ISODate;
  predictedEndDate: ISODate;
  preview: MoveResultDTO;
}

/**
 * Preview → (confirm when other projects move) → apply → undo toast.
 * Used by timeline drags, keyboard nudges and the project schedule form.
 */
export function useMoveProject() {
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [checking, setChecking] = useState<{ projectId: number; startDate: ISODate; predictedEndDate: ISODate } | null>(null);
  const { data } = useProjects();
  const applyChanges = useApplyDateChanges();
  const undo = useUndo();
  const toast = useUiStore((s) => s.toast);
  const setShiftOrder = useUiStore((s) => s.setShiftOrder);

  const { data: users } = useUsers();
  const names = new Map((data?.projects ?? []).map((p) => [p.id, p.name]));
  const nameOf = (id: number) => names.get(id) ?? `Project #${id}`;
  const ownerOf = (projectId: number) => {
    const ownerId = data?.projects.find((p) => p.id === projectId)?.ownerId;
    return users?.find((u) => u.id === ownerId)?.displayName ?? null;
  };

  /** Tells the user they can't move this project and who can; nothing is written. */
  function refuseMove(projectId: number) {
    toast({ message: moveRefusedMessage(ownerOf(projectId)), tone: "error" });
  }

  /** A refused move reads as the warning, not a bare 403. */
  const moveError = (projectId: number, err: unknown) =>
    err instanceof ApiError && err.status === 403 ? refuseMove(projectId) : toast({ message: errorMessage(err), tone: "error" });

  const apply = useMutation({
    mutationFn: (move: Omit<PendingMove, "preview">) =>
      endpoints.move(move.projectId, { startDate: move.startDate, predictedEndDate: move.predictedEndDate }),
    onSuccess: (result, move) => {
      setShiftOrder(result.changes.filter((c) => c.projectId !== move.projectId).map((c) => c.projectId));
      applyChanges(result.changes);
      setPending(null);
      const others = result.changes.length - 1;
      toast({
        message: `Moved ${nameOf(move.projectId)}${others > 0 ? ` and ${others} dependent project${others === 1 ? "" : "s"}` : ""}`,
        action: result.batchId
          ? {
              label: "Undo",
              onClick: () =>
                undo.mutate(result.batchId!, {
                  onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
                }),
            }
          : undefined,
      });
    },
    onError: (err, move) => moveError(move.projectId, err),
    onSettled: () => setChecking(null),
  });

  async function requestMove(project: ProjectDTO, startDate: ISODate, predictedEndDate: ISODate) {
    if (startDate === project.startDate && predictedEndDate === project.predictedEndDate) return;
    if (!canReschedule(project)) return refuseMove(project.id);
    const move = { projectId: project.id, startDate, predictedEndDate };
    setChecking(move);
    try {
      const preview = await endpoints.previewMove(project.id, { startDate, predictedEndDate });
      if (preview.changes.length <= 1 && preview.conflicts.length === 0) {
        apply.mutate(move);
      } else {
        setPending({ ...move, preview });
        setChecking(null);
      }
    } catch (err) {
      moveError(project.id, err);
      setChecking(null);
    }
  }

  const dialog = (
    <Modal
      open={pending !== null}
      onOpenChange={(open) => !open && !apply.isPending && setPending(null)}
      title={pending?.preview.conflicts.length ? "This move is blocked" : "Confirm schedule change"}
      description={
        pending
          ? pending.preview.conflicts.some((c) => c.waitsOn !== undefined)
            ? "This project can't start before a project it waits on, under way or completed, is done."
            : pending.preview.conflicts.length
            ? "Moving this project would push a pinned or completed project."
            : `This will move ${pending.preview.changes.length} projects.`
          : undefined
      }
      wide
    >
      {pending && (
        <div className="space-y-4">
          <ul className="divide-y divide-zinc-800 overflow-hidden rounded-lg border border-zinc-800">
            {pending.preview.changes.map((c) => (
              <li key={c.projectId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
                <span className="min-w-0 truncate font-medium">{nameOf(c.projectId)}</span>
                <span className="flex shrink-0 flex-wrap items-center gap-2 text-xs text-zinc-400 tabular-nums">
                  <span>
                    <span className="sr-only">from </span>
                    {formatDate(c.oldStart)} – {formatDate(c.oldEnd)}
                  </span>
                  <ArrowRight size={12} aria-hidden />
                  <span className="text-zinc-100">
                    <span className="sr-only">to </span>
                    {formatDate(c.newStart)} – {formatDate(c.newEnd)}
                  </span>
                </span>
              </li>
            ))}
            {pending.preview.conflicts.map((c) => (
              <li key={`conflict-${c.projectId}`} className="flex items-center justify-between gap-3 bg-rose-950/40 px-3 py-2">
                <span className="flex items-center gap-2 truncate font-medium text-rose-200">
                  {c.waitsOn === undefined ? <Pin size={13} /> : <Link2 size={13} />} {nameOf(c.projectId)}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-xs text-rose-300">
                  <AlertTriangle size={12} />
                  {c.waitsOn === undefined
                    ? `would need to start ${formatDate(c.requiredStart)}`
                    : `waits on ${nameOf(c.waitsOn)}, so can't start before ${formatDate(c.requiredStart)}`}
                </span>
              </li>
            ))}
          </ul>
          {pending.preview.conflicts.length === 0 && (pending.preview.shiftedPhases > 0 || pending.preview.shiftedTasks > 0) && (
            <p className="text-xs text-zinc-400">
              Also shifts {pending.preview.shiftedPhases} phase{pending.preview.shiftedPhases === 1 ? "" : "s"} and{" "}
              {pending.preview.shiftedTasks} open task{pending.preview.shiftedTasks === 1 ? "" : "s"} by the same working days. Done
              tasks keep their dates.
            </p>
          )}
          <ErrorText error={apply.error} />
          <div className="flex justify-end gap-2">
            <Button onClick={() => setPending(null)} disabled={apply.isPending}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={pending.preview.conflicts.length > 0 || apply.isPending}
              onClick={() => apply.mutate(pending)}
            >
              {apply.isPending ? "Moving…" : `Move ${pending.preview.changes.length} projects`}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );

  /** Dates the UI should hold a project at while a move is being checked or confirmed. */
  const held = pending ?? checking;

  return { requestMove, refuseMove, dialog, held, busy: checking !== null || apply.isPending };
}
