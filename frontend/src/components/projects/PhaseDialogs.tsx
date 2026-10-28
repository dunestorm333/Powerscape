import { defaultCalendar, type PhaseDTO, type TaskDTO } from "@powerscape/shared";
import { Forward, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../../api/client";
import { defaultPhaseStart } from "../../lib/phaseCanvas";
import { ESC_LOCAL } from "../shared/Menu";
import { Button, ErrorText, Field, Modal } from "../shared/ui";
import { useCanvas } from "./canvasContext";

/**
 * Delete a phase. A phase with tasks can't simply be deleted (§2.4): the dialog offers to move
 * them to another phase first. The server's refusal (e.g. the last phase, or tasks that would
 * start before the target can) is shown as is.
 */
export function DeletePhaseDialog({
  phase,
  taskCount,
  onClose,
  onDelete,
}: {
  phase: PhaseDTO | null;
  taskCount: number;
  onClose: () => void;
  onDelete: (phase: PhaseDTO, moveTasksTo: number | undefined) => Promise<unknown>;
}) {
  return (
    <Modal
      open={phase !== null}
      onOpenChange={(open) => !open && onClose()}
      title={phase ? `Delete “${phase.name}”?` : "Delete phase"}
      description={
        taskCount > 0
          ? `It still has ${taskCount} task${taskCount === 1 ? "" : "s"}. Choose a phase to move ${taskCount === 1 ? "it" : "them"} to.`
          : "The phase has no tasks. You can undo this afterwards."
      }
    >
      {phase && <DeletePhaseForm key={phase.id} phase={phase} taskCount={taskCount} onClose={onClose} onDelete={onDelete} />}
    </Modal>
  );
}

function DeletePhaseForm({
  phase,
  taskCount,
  onClose,
  onDelete,
}: {
  phase: PhaseDTO;
  taskCount: number;
  onClose: () => void;
  onDelete: (phase: PhaseDTO, moveTasksTo: number | undefined) => Promise<unknown>;
}) {
  const c = useCanvas();
  const others = c.phases.filter((p) => p.id !== phase.id);
  // Default to the next phase (merging forward), else the previous one.
  const at = c.phases.findIndex((p) => p.id === phase.id);
  const fallback = c.phases[at + 1] ?? c.phases[at - 1];
  const [target, setTarget] = useState<number | "">(fallback?.id ?? "");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onDelete(phase, taskCount > 0 && target !== "" ? target : undefined);
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {taskCount > 0 && others.length > 0 && (
        <Field label="Move its tasks to">
          <select className="input" value={target} onChange={(e) => setTarget(e.target.value ? Number(e.target.value) : "")}>
            {others.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <ErrorText error={error} />
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="danger" disabled={busy}>
          {busy ? "Deleting…" : taskCount > 0 ? "Move tasks and delete" : "Delete phase"}
        </Button>
      </div>
    </form>
  );
}

/** Dropping a task on Delegate offers to hand it to someone else (§2.6). */
export function DelegateDialog({
  task,
  onClose,
  onConfirm,
}: {
  task: TaskDTO | null;
  onClose: () => void;
  onConfirm: (task: TaskDTO, ownerId: number) => void;
}) {
  const c = useCanvas();
  const [ownerId, setOwnerId] = useState<number | null>(null);
  const chosen = ownerId ?? task?.ownerId ?? c.defaultOwnerId;
  const close = () => {
    setOwnerId(null);
    onClose();
  };
  return (
    <Modal
      open={task !== null}
      onOpenChange={(open) => !open && close()}
      title={task ? `Delegate “${task.title}”` : "Delegate"}
      description="Delegated tasks restart their SLA clock with the Delegate target. Hand it to someone else?"
    >
      {task && (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onConfirm(task, chosen);
            setOwnerId(null);
          }}
        >
          <Field label="Owner">
            <select className="input" value={chosen} onChange={(e) => setOwnerId(Number(e.target.value))}>
              {c.owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                  {o.id === task.ownerId ? " (current owner)" : ""}
                </option>
              ))}
            </select>
          </Field>
          <div className="flex justify-end gap-2">
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary">
              <Forward size={14} /> {chosen === task.ownerId ? "Delegate, keep owner" : "Delegate and reassign"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** The last column of the canvas: add a phase (name and start date; its end comes from its tasks). */
export function AddPhaseColumn({
  projectStart,
  open,
  onOpenChange,
  onCreate,
}: {
  projectStart: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (name: string, startDate: string) => Promise<unknown>;
}) {
  const c = useCanvas();
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wasOpen, setWasOpen] = useState(false);

  // Reset the form each time it opens (it can also be opened from the toolbar).
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName("");
      setStartDate(defaultPhaseStart(c.phases, projectStart, defaultCalendar));
      setError(null);
    }
  }

  if (!c.canEdit) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate(name.trim(), startDate);
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-[min(280px,calc(100vw-5rem))] shrink-0">
      {open ? (
        <form
          onSubmit={submit}
          {...ESC_LOCAL}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onOpenChange(false);
            }
          }}
          className="space-y-3 rounded-xl border border-zinc-700 bg-zinc-900/70 p-3"
        >
          <h3 className="font-semibold">New phase</h3>
          <Field label="Name">
            <input autoFocus className="input py-1.5" maxLength={200} required value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Start" hint="Its end follows its last task">
            <input type="date" className="input py-1.5" required value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          {error && <ErrorText error={new Error(error)} />}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!name.trim() || busy}>
              {busy ? "Adding…" : "Add phase"}
            </Button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => onOpenChange(true)}
          className="flex h-24 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-700 text-zinc-400 transition-colors hover:border-zinc-500 hover:bg-zinc-900/50 hover:text-zinc-100"
        >
          <Plus size={16} /> Add phase
        </button>
      )}
    </div>
  );
}
