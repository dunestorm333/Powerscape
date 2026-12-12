import type { PhaseDTO, TaskDTO } from "@powerscape/shared";
import { Forward, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../../api/client";
import { ESC_LOCAL } from "../shared/Menu";
import { Button, ErrorText, Field, Modal } from "../shared/ui";
import { useProjects } from "../../queries/useProjects";
import { usePhaseList } from "../../queries/usePhases";
import type { PhaseDeleteChoice } from "../../api/endpoints";
import { useCanvas } from "./canvasContext";

/** A Team Board phase stays on the board alone until it is linked to a project. */
const TEAM_ONLY = "";

/**
 * The projects a Team Board phase can be linked to: the workspace's roadmap projects that aren't
 * archived and where the viewer may add phases (owners and admins), by name.
 */
function useLinkTargets() {
  const { data } = useProjects();
  return (data?.projects ?? [])
    .filter((p) => p.myRole === "admin" && p.status !== "archived")
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The project picker shared by the new-phase form and the Link dialog. */
function ProjectSelect({ value, onChange, allowNone }: { value: string; onChange: (value: string) => void; allowNone: boolean }) {
  const targets = useLinkTargets();
  return (
    <select className="input py-1.5" value={value} onChange={(e) => onChange(e.target.value)}>
      {allowNone && <option value={TEAM_ONLY}>No project</option>}
      {!allowNone && value === TEAM_ONLY && (
        <option value={TEAM_ONLY} disabled>
          {targets.length === 0 ? "No project you can add phases to" : "Choose a project"}
        </option>
      )}
      {targets.map((p) => (
        <option key={p.id} value={String(p.id)}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

/**
 * Links one of the Team Board's own phases to a project: the phase and its tasks become that
 * project's last phase, still unscheduled, so they stay on the board under the project's name.
 */
export function LinkPhaseDialog({
  phase,
  onClose,
  onLink,
}: {
  phase: PhaseDTO | null;
  onClose: () => void;
  onLink: (phase: PhaseDTO, projectId: number) => Promise<unknown>;
}) {
  return (
    <Modal
      open={phase !== null}
      onOpenChange={(open) => !open && onClose()}
      title={phase ? `Link “${phase.name}” to a project` : "Link to a project"}
      description="The phase and its tasks become the project's last phase, unscheduled."
    >
      {phase && <LinkPhaseForm key={phase.id} phase={phase} onClose={onClose} onLink={onLink} />}
    </Modal>
  );
}

function LinkPhaseForm({ phase, onClose, onLink }: { phase: PhaseDTO; onClose: () => void; onLink: (phase: PhaseDTO, projectId: number) => Promise<unknown> }) {
  const [target, setTarget] = useState(TEAM_ONLY);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (target === TEAM_ONLY) return;
    setBusy(true);
    setError(null);
    try {
      await onLink(phase, Number(target));
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Project">
        <ProjectSelect value={target} onChange={setTarget} allowNone={false} />
      </Field>
      <ErrorText error={error} />
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy || target === TEAM_ONLY}>
          {busy ? "Linking…" : "Link phase"}
        </Button>
      </div>
    </form>
  );
}

/**
 * Delete a phase. A phase with tasks offers two ways: move them to another phase of its project
 * (the default), or archive them (the checkbox, unticked until chosen). The server's refusal (e.g. Personal Board's last
 * column, or started work moving into a blocked phase) is shown as is.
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
  onDelete: (phase: PhaseDTO, choice: PhaseDeleteChoice) => Promise<unknown>;
}) {
  const many = taskCount === 1 ? "it" : "them";
  return (
    <Modal
      open={phase !== null}
      onOpenChange={(open) => !open && onClose()}
      title={phase ? `Delete “${phase.name}”?` : "Delete phase"}
      description={
        taskCount > 0
          ? `It still has ${taskCount} task${taskCount === 1 ? "" : "s"}. Move ${many} to another phase, or archive ${many}. You can undo this afterwards.`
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
  onDelete: (phase: PhaseDTO, choice: PhaseDeleteChoice) => Promise<unknown>;
}) {
  const c = useCanvas();
  // Tasks only move within their project, to any of its phases: on Team Board the canvas shows
  // only its unscheduled ones, so the project's own list is read too.
  const { data: list } = usePhaseList(phase.projectId);
  const siblings = (list?.phases ?? c.phases).filter((p) => p.projectId === phase.projectId);
  const others = siblings.filter((p) => p.id !== phase.id);
  // Default to the next phase (merging forward), else the previous one.
  const at = siblings.findIndex((p) => p.id === phase.id);
  const fallback = siblings[at + 1] ?? siblings[at - 1];
  const [picked, setPicked] = useState<number | "" | null>(null);
  const target = picked ?? fallback?.id ?? "";
  // Unticked, the tasks move (the default); ticked, they are archived. With nowhere to move them, archiving is the only way.
  const [archiveTicked, setArchiveTicked] = useState(false);
  const archive = taskCount > 0 && (archiveTicked || others.length === 0);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (taskCount > 0 && !archive && target === "") return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(phase, taskCount === 0 ? {} : archive ? { archiveTasks: true } : { moveTasksTo: target as number });
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {taskCount > 0 && (
        <>
          {others.length > 0 ? (
            <Field label="Move its tasks to">
              <select className="input" value={target} disabled={archive} onChange={(e) => setPicked(e.target.value ? Number(e.target.value) : "")}>
                {others.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <p className="text-sm text-zinc-400">This project has no other phase to move them to, so they can only be archived.</p>
          )}
          <label className={`flex items-start gap-2 text-sm ${others.length === 0 ? "opacity-70" : "cursor-pointer"}`}>
            <input
              type="checkbox"
              className="mt-0.5 accent-rose-500"
              checked={archive}
              disabled={others.length === 0}
              onChange={(e) => setArchiveTicked(e.target.checked)}
            />
            <span>
              <span className="font-medium text-rose-300">Archive its tasks instead</span>
              <span className="block text-xs text-zinc-500">They can be restored later.</span>
            </span>
          </label>
        </>
      )}
      <ErrorText error={error} />
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant={taskCount > 0 && !archive ? "primary" : "danger"} disabled={busy || (taskCount > 0 && !archive && target === "")}>
          {busy ? "Deleting…" : taskCount === 0 ? "Delete phase" : archive ? "Archive tasks and delete" : "Move tasks and delete"}
        </Button>
      </div>
    </form>
  );
}

/** Dropping a task on Delegate offers to hand it to someone else. */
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
      description="Choose who takes over this task."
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
              {c.personal ? "Your Personal Board is private, so there is no one to hand this to." : "There is no one else on this project to hand it to."}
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
  /** The phase's name, and on the Team Board the project to link it to (null: the board alone). */
  onCreate: (name: string, projectId: number | null) => Promise<unknown>;
}) {
  const c = useCanvas();
  const [name, setName] = useState("");
  const [project, setProject] = useState(TEAM_ONLY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wasOpen, setWasOpen] = useState(false);

  // Reset the form each time it opens (it can also be opened from the toolbar).
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName("");
      setProject(TEAM_ONLY);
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
      await onCreate(name.trim(), project === TEAM_ONLY ? null : Number(project));
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    /* One 280px column in both layouts: the width of a column in the columns layout, and a compact
       control under the last row in the rows layout (never the full row width). `min()` guards narrow windows. */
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
          {c.teamBoard && (
            <Field label="Project">
              <ProjectSelect value={project} onChange={setProject} allowNone />
            </Field>
          )}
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
        /* In the rows layout this sits below full-width rows: a compact column-width strip (h-12)
           rather than a slab reserving a whole band of height. */
        // Styled like an unscheduled phase: the same see-through (and, over a background, frosted)
        // island with a soft shadow (index.css, [data-add-phase] with [data-unscheduled]), but with a
        // thick 3px outline in the theme's ink, as thick and as contrasting as the schedule divider, so
        // it reads as something to click.
        <button
          type="button"
          onClick={() => onOpenChange(true)}
          data-add-phase
          data-unscheduled
          className={`relative flex w-full items-center justify-center gap-1.5 rounded-xl border-[3px] border-zinc-100/70 text-zinc-300 shadow-lg shadow-black/20 transition-colors hover:border-zinc-100 hover:text-zinc-100 ${
            c.layout === "rows" ? "h-12 shrink-0" : "h-24"
          }`}
        >
          <Plus size={16} /> Add phase
        </button>
      )}
    </div>
  );
}
