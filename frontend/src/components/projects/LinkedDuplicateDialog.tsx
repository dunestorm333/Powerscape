import type { PhaseDTO, TaskDTO } from "@powerscape/shared";
import { useState, type FormEvent } from "react";
import { Button, Field, Modal } from "../shared/ui";

/** Asks where the linked copy of a card goes: any phase of this project (of the board, on the personal board). */
export function LinkedDuplicateDialog({
  task,
  phases,
  onClose,
  onConfirm,
}: {
  task: TaskDTO | null;
  phases: readonly PhaseDTO[];
  onClose: () => void;
  onConfirm: (task: TaskDTO, phaseId: number) => void;
}) {
  return (
    <Modal
      open={task !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Linked duplicate"
      description="Sub-tasks and tags stay shared with the original; status and owner are independent."
    >
      {task && <LinkedForm key={task.id} task={task} phases={phases} onClose={onClose} onConfirm={onConfirm} />}
    </Modal>
  );
}

function LinkedForm({
  task,
  phases,
  onClose,
  onConfirm,
}: {
  task: TaskDTO;
  phases: readonly PhaseDTO[];
  onClose: () => void;
  onConfirm: (task: TaskDTO, phaseId: number) => void;
}) {
  const [phaseId, setPhaseId] = useState(task.phaseId);
  function submit(e: FormEvent) {
    e.preventDefault();
    // Portalled out of the task sheet's <form>, but React still bubbles submit to it.
    e.stopPropagation();
    onConfirm(task, phaseId);
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="truncate text-sm text-zinc-300">{task.title}</p>
      <Field label="Phase for the copy">
        <select className="input" value={phaseId} onChange={(e) => setPhaseId(Number(e.target.value))}>
          {phases.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary">
          Create linked duplicate
        </Button>
      </div>
    </form>
  );
}
