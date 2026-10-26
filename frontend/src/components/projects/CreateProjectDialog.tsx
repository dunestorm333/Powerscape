import { addDays, todayISO } from "@powerscape/shared";
import { useState, type FormEvent } from "react";
import { PROJECT_COLORS } from "../../lib/animations";
import { useMe } from "../../queries/useAuth";
import { useCreateProject } from "../../queries/useProjects";
import { useUsers } from "../../queries/useTeam";
import { useUiStore } from "../../stores/uiStore";
import { Button, ErrorText, Field, Modal } from "../shared/ui";

export function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-2">
      {PROJECT_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={c}
          onClick={() => onChange(c)}
          className={`size-6 rounded-full transition-transform hover:scale-110 ${value === c ? "ring-2 ring-zinc-50 ring-offset-2 ring-offset-zinc-900" : ""}`}
          style={{ background: c }}
        />
      ))}
    </div>
  );
}

export function CreateProjectDialog() {
  const open = useUiStore((s) => s.createProjectOpen);
  const setOpen = useUiStore((s) => s.setCreateProjectOpen);
  return (
    <Modal open={open} onOpenChange={setOpen} title="New project" description="Add a project to the roadmap." wide>
      {open && <CreateProjectForm onDone={() => setOpen(false)} />}
    </Modal>
  );
}

function CreateProjectForm({ onDone }: { onDone: () => void }) {
  const me = useMe();
  const { data: users = [] } = useUsers();
  const create = useCreateProject();
  const toast = useUiStore((s) => s.toast);
  const today = todayISO();
  const [form, setForm] = useState({
    name: "",
    description: "",
    startDate: today,
    predictedEndDate: addDays(today, 27),
    colorTag: PROJECT_COLORS[Math.floor(Math.random() * PROJECT_COLORS.length)]!,
    ownerId: me.id,
    isPinned: false,
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate(form, {
      onSuccess: (project) => {
        toast({ message: `Created ${project.name}` });
        onDone();
      },
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Name">
        <input className="input" required autoFocus maxLength={200} value={form.name} onChange={(e) => set("name", e.target.value)} />
      </Field>
      <Field label="Description">
        <textarea className="input min-h-20" value={form.description} onChange={(e) => set("description", e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Start date">
          <input type="date" className="input" required value={form.startDate} onChange={(e) => set("startDate", e.target.value)} />
        </Field>
        <Field label="Predicted end date">
          <input
            type="date"
            className="input"
            required
            min={form.startDate}
            value={form.predictedEndDate}
            onChange={(e) => set("predictedEndDate", e.target.value)}
          />
        </Field>
      </div>
      <Field label="Owner">
        <select className="input" value={form.ownerId} onChange={(e) => set("ownerId", Number(e.target.value))}>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.displayName} ({u.email})
            </option>
          ))}
        </select>
      </Field>
      <div>
        <span className="label">Colour</span>
        <ColorPicker value={form.colorTag} onChange={(c) => set("colorTag", c)} />
      </div>
      <label className="flex items-center gap-2 text-zinc-300">
        <input type="checkbox" checked={form.isPinned} onChange={(e) => set("isPinned", e.target.checked)} />
        Pinned — auto-shift never moves this project
      </label>
      <ErrorText error={create.error} />
      <div className="flex justify-end gap-2 pt-2">
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={create.isPending}>
          {create.isPending ? "Creating…" : "Create project"}
        </Button>
      </div>
    </form>
  );
}
