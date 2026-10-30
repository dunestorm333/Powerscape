import { todayISO, type TaskDTO } from "@powerscape/shared";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../../api/client";
import type { DateRange } from "../../lib/dateRange";
import { useMoveToRoadmap } from "../../queries/usePersonalBoard";
import { usePhaseList } from "../../queries/usePhases";
import { useProjects } from "../../queries/useProjects";
import { DateRangePicker } from "../shared/DateRangePicker";
import { Button, ErrorText, Field, Modal } from "../shared/ui";

/** Moves a personal task onto the roadmap: pick an editable project, a phase and start/due dates. */
export function MoveToRoadmapDialog({ task, onClose, onMoved }: { task: TaskDTO | null; onClose: () => void; onMoved?: () => void }) {
  return (
    <Modal
      open={task !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Move to roadmap"
      description="The task leaves your board and moves into the chosen phase, with its sub-tasks. You stay its owner."
    >
      {task && <MoveForm key={task.id} task={task} onClose={onClose} onMoved={onMoved} />}
    </Modal>
  );
}

function MoveForm({ task, onClose, onMoved }: { task: TaskDTO; onClose: () => void; onMoved?: () => void }) {
  const projects = useProjects();
  const editable = (projects.data?.projects ?? []).filter((p) => p.myRole !== "viewer" && p.status !== "archived");
  const [projectId, setProjectId] = useState<number | null>(null);
  const [phaseId, setPhaseId] = useState<number | null>(null);
  const [range, setRange] = useState<DateRange>({ start: todayISO(), end: task.dueDate >= todayISO() ? task.dueDate : todayISO() });
  const phases = usePhaseList(projectId ?? 0);
  const phaseOptions = projectId === null ? [] : (phases.data?.phases ?? []);
  const move = useMoveToRoadmap();
  const project = editable.find((p) => p.id === projectId);
  const ready = project && phaseId !== null && range.start !== "" && range.end !== "";

  function submit(e: FormEvent) {
    e.preventDefault();
    // This form is portalled out of the task sheet's <form>, but React still bubbles submit to it.
    e.stopPropagation();
    if (!ready || !project) return;
    move.mutate({ id: task.id, projectName: project.name, input: { projectId: project.id, phaseId, startDate: range.start, dueDate: range.end } }, {
        onSuccess: () => {
          onClose();
          onMoved?.();
        },
      },);
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="truncate text-sm text-zinc-300">{task.title}</p>
      <Field label="Project">
        <select
          className="input"
          value={projectId ?? ""}
          onChange={(e) => {
            setProjectId(e.target.value ? Number(e.target.value) : null);
            setPhaseId(null);
          }}
        >
          <option value="">{projects.isLoading ? "Loading…" : "Choose a project"}</option>
          {editable.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Phase" hint={project && phases.isSuccess && phaseOptions.length === 0 ? "This project has no phases yet." : undefined}>
        <select className="input" value={phaseId ?? ""} disabled={projectId === null} onChange={(e) => setPhaseId(e.target.value ? Number(e.target.value) : null)}>
          <option value="">{projectId !== null && phases.isLoading ? "Loading…" : "Choose a phase"}</option>
          {phaseOptions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <DateRangePicker label="Start and due date" startLabel="start" endLabel="due date" value={range} onChange={setRange} />
      {move.error && <ErrorText error={new Error(errorMessage(move.error))} />}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!ready || move.isPending}>
          {move.isPending ? "Moving…" : "Move to roadmap"}
        </Button>
      </div>
    </form>
  );
}

/** "Move to roadmap…" for the personal board's task sheet footer. */
export function MoveToRoadmapButton({ task, onMoved }: { task: TaskDTO; onMoved?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Move to roadmap…</Button>
      <MoveToRoadmapDialog task={open ? task : null} onClose={() => setOpen(false)} onMoved={onMoved} />
    </>
  );
}
