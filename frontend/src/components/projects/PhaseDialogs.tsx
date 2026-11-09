import type { PhaseDTO, TaskDTO } from "@powerscape/shared";
import { Forward, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../../api/client";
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
  // Delegating always hands the task over: the current owner isn't an option, and nothing is
  // chosen until the user picks someone.
  const candidates = task ? c.owners.filter((o) => o.id !== task.ownerId) : [];
  const chosen = ownerId !== null && candidates.some((o) => o.id === ownerId) ? ownerId : null;
  const close = () => {
    setOwnerId(null);
    onClose();
  };
  return (
    <Modal
      open={task !== null}
      onOpenChange={(open) => !open && close()}
      title={task ? `Delegate “${task.title}”` : "Delegate"}
      description="Choose who takes this task over. It only moves to Delegate once someone else owns it."
    >
      {task && (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (chosen === null) return;
            onConfirm(task, chosen);
            setOwnerId(null);
          }}
        >
          {candidates.length === 0 ? (
            <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
              {c.personal ? "Your personal board is private, so there is no one to hand this to." : "There is no one else on this project to hand it to. Add a member first."}
            </p>
          ) : (
            <Field label="New owner">
              <select className="input" value={chosen ?? ""} onChange={(e) => setOwnerId(e.target.value ? Number(e.target.value) : null)}>
                <option value="" disabled>
                  Choose a member…
                </option>
                {candidates.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <div className="flex justify-end gap-2">
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={chosen === null}>
              <Forward size={14} /> Delegate and reassign
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/**
 * The last column of the canvas: add a phase. It gets the default dates (starting and ending on
 * the working day after the previous phase ends); the Schedule dialog sets them afterwards.
 */
export function AddPhaseColumn({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (name: string) => Promise<unknown>;
}) {
  const c = useCanvas();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wasOpen, setWasOpen] = useState(false);

  // Reset the form each time it opens (it can also be opened from the toolbar).
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName("");
      setError(null);
    }
  }

  if (!c.canEdit) return null;

  const ready = name.trim() !== "";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate(name.trim());
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    /* One 280px column in both layouts: the width of the Horizontal canvas's column, and a compact
       control under the last row in Vertical (never the full row width). `min()` guards narrow windows. */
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
          {error && <ErrorText error={new Error(error)} />}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!ready || busy}>
              {busy ? "Adding…" : "Add phase"}
            </Button>
          </div>
        </form>
      ) : (
        /* In vertical layout this sits below full-width rows: a compact column-width strip (h-12)
           rather than a slab reserving a whole band of height. */
        <button
          type="button"
          onClick={() => onOpenChange(true)}
          className={`flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-700 text-zinc-400 transition-colors hover:border-zinc-500 hover:bg-zinc-900/50 hover:text-zinc-100 ${
            c.layout === "vertical" ? "h-12 shrink-0" : "h-24"
          }`}
        >
          <Plus size={16} /> Add phase
        </button>
      )}
    </div>
  );
}
