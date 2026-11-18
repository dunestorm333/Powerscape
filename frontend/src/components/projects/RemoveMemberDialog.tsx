import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { endpoints } from "../../api/endpoints";
import { errorMessage } from "../../api/client";
import { projectKeys, useRemoveMember } from "../../queries/useProjects";
import { useUiStore } from "../../stores/uiStore";
import { Button, ErrorText, Modal } from "../shared/ui";

interface Removal {
  userId: number;
  name: string;
  /** Tasks (sub-tasks included) they own in the project. */
  tasks: number;
}

/**
 * Removing a member from a project. Someone who owns no tasks is removed straight away; someone
 * who does is asked about their tasks first. Roadmap tasks always have an owner, so the choice is
 * to hand them to another member of the project (the project's owner by default) or to leave them
 * with the person being removed.
 */
export function useMemberRemoval(projectId: number, projectOwnerId: number): { ask: (r: Removal) => void; dialog: ReactNode } {
  const remove = useRemoveMember(projectId);
  const toast = useUiStore((s) => s.toast);
  const [pending, setPending] = useState<Removal | null>(null);
  const done = (r: Removal, reassignTo?: number) =>
    remove.mutate(
      { userId: r.userId, ...(reassignTo === undefined ? {} : { reassignTo }) },
      {
        onSuccess: () => setPending(null),
        onError: (err) => {
          setPending(null);
          toast({ message: errorMessage(err), tone: "error" });
        },
      },
    );
  return {
    ask: (r) => (r.tasks === 0 ? done(r) : setPending(r)),
    dialog: pending && <RemoveMemberDialog key={pending.userId} projectId={projectId} projectOwnerId={projectOwnerId} removal={pending} busy={remove.isPending} error={remove.error} onCancel={() => setPending(null)} onConfirm={(to) => done(pending, to)} />,
  };
}

function RemoveMemberDialog({
  projectId,
  projectOwnerId,
  removal,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  projectId: number;
  projectOwnerId: number;
  removal: Removal;
  busy: boolean;
  error: unknown;
  onCancel: () => void;
  onConfirm: (reassignTo: number | undefined) => void;
}) {
  const { data: members = [] } = useQuery({ queryKey: projectKeys.members(projectId), queryFn: () => endpoints.members(projectId) });
  const others = members.filter((m) => m.userId !== removal.userId);
  const [mode, setMode] = useState<"reassign" | "keep">("reassign");
  const [target, setTarget] = useState<number | null>(null);
  const chosen = target ?? (others.some((m) => m.userId === projectOwnerId) ? projectOwnerId : (others[0]?.userId ?? null));
  const n = removal.tasks;
  const tasks = `${n} task${n === 1 ? "" : "s"}`;
  return (
    <Modal open onOpenChange={(o) => !o && !busy && onCancel()} title={`Remove ${removal.name}?`}>
      <div className="space-y-3 text-sm text-zinc-300">
        <p>
          {removal.name} owns {tasks} in this project. Every task needs an owner, so choose where {n === 1 ? "it goes" : "they go"}.
        </p>
        <fieldset className="space-y-2">
          <legend className="sr-only">Their tasks</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="task-handling" checked={mode === "reassign"} onChange={() => setMode("reassign")} />
            <span>Reassign {n === 1 ? "it" : "them"} to</span>
            <select
              aria-label="Reassign tasks to"
              className="input w-auto py-1 text-xs"
              value={chosen ?? ""}
              disabled={mode !== "reassign" || others.length === 0}
              onChange={(e) => setTarget(Number(e.target.value))}
            >
              {others.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.displayName}
                  {m.userId === projectOwnerId ? " (owner)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="task-handling" checked={mode === "keep"} onChange={() => setMode("keep")} />
            <span>Leave {n === 1 ? "it" : "them"} assigned to {removal.name}</span>
          </label>
        </fieldset>
        <ErrorText error={error} />
        <div className="flex justify-end gap-2">
          <Button onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || (mode === "reassign" && chosen === null)} onClick={() => onConfirm(mode === "reassign" ? (chosen ?? undefined) : undefined)}>
            {busy ? "Removing…" : "Remove from project"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
