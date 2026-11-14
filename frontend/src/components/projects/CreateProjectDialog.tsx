import { addDays, todayISO, toWorkingRange } from "@powerscape/shared";
import { useState, type FormEvent } from "react";
import { PROJECT_COLORS } from "../../lib/animations";
import { useMe } from "../../queries/useAuth";
import { useCreateProject } from "../../queries/useProjects";
import { useUsers } from "../../queries/useTeam";
import { useUiStore } from "../../stores/uiStore";
import { Button, ErrorText, Field, Modal } from "../shared/ui";
import { ProjectDatesField } from "./ScheduleCalendar";
import { useWorkingCalendar } from "../../queries/useWorkspaceSettings";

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
    <Modal open={open} onOpenChange={setOpen} title="New project" description="Add a project to the roadmap." fill>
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
  const cal = useWorkingCalendar();
  // Four weeks from today, on working days (weekdays unless weekends are working days).
  const [defaults] = useState(() => toWorkingRange(today, addDays(today, 27), cal));
  const [form, setForm] = useState({
    name: "",
    description: "",
    startDate: defaults.start,
    predictedEndDate: defaults.end,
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
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="grid min-h-0 flex-1 gap-6 md:grid-cols-2 md:grid-rows-[minmax(0,1fr)]">
        {/* The negative margin leaves room for focus rings, which the scrolling column would clip. */}
        <div className="-m-1 min-h-0 space-y-4 p-1 md:overflow-y-auto">
          <Field label="Name">
            <input className="input" required autoFocus maxLength={200} value={form.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Description">
            <textarea className="input min-h-20" value={form.description} onChange={(e) => set("description", e.target.value)} />
          </Field>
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
        </div>
        <div className="flex min-h-0 flex-col">
          <ProjectDatesField
            alwaysOpen
            calendarClassName="max-h-80"
            value={{ startDate: form.startDate, endDate: form.predictedEndDate }}
            onChange={(v) => setForm((f) => ({ ...f, startDate: v.startDate, predictedEndDate: v.endDate }))}
            scrollTo={today}
          />
        </div>
      </div>
      <ErrorText error={create.error} />
      <div className="flex shrink-0 justify-end gap-2">
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={create.isPending}>
          {create.isPending ? "Creating…" : "Create project"}
        </Button>
      </div>
    </form>
  );
}
