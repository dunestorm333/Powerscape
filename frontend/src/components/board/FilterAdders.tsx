import type { ProjectRole } from "@powerscape/shared";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { errorMessage } from "../../api/client";
import { TAG_NAME_MAX, TAG_SWATCHES } from "../../lib/tags";
import { useAddMember } from "../../queries/useProjects";
import { useCreateProjectTag, useProjectTags } from "../../queries/useProjectTags";
import { useCreateTag, useTags } from "../../queries/useTags";
import { useUsers } from "../../queries/useTeam";
import { useAnchoredPopover } from "../../hooks/useAnchoredPopover";
import { Button, ErrorText } from "../shared/ui";
import { SwatchPicker } from "../tags/TagPicker";

/**
 * A small round "+" in the filter pill that opens a form beneath it; closes on Esc, a click outside
 * or `close()`. The form is fixed-positioned under the button so the bar's sideways scroller
 * doesn't clip it (see useAnchoredPopover).
 */
function AddPopover({ label, align = "left", children }: { label: string; align?: "left" | "right"; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  useAnchoredPopover(open, buttonRef, popoverRef, align);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative flex">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((o) => !o)}
        // Same box as a chip: its padding, border and line height.
        className="relative mx-0.5 inline-flex items-center rounded-full border border-dashed border-zinc-600 px-1.5 py-0.5 text-xs text-zinc-400 transition-colors hover:border-zinc-400 hover:text-zinc-100"
      >
        <span className="flex h-4 items-center">
          <Plus size={12} aria-hidden />
        </span>
      </button>
      {open && (
        <div ref={popoverRef} role="dialog" aria-label={label} className="fixed top-0 left-0 z-50 w-64 max-w-[calc(100vw-2rem)] space-y-2 rounded-xl border border-zinc-700 bg-zinc-900 p-2.5 whitespace-normal shadow-xl">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/** Creates a task tag in line: a name and a colour. */
export function AddTagButton() {
  const { data: tags = [] } = useTags();
  const create = useCreateTag();
  return <NewTagForm label="New tag" tags={tags} create={create} />;
}

/** Creates a project tag in line (the roadmap filter bar's add button). */
export function AddProjectTagButton() {
  const { data: tags = [] } = useProjectTags();
  const create = useCreateProjectTag();
  return <NewTagForm label="New project tag" tags={tags} create={create} />;
}

function NewTagForm({
  label,
  tags,
  create,
}: {
  label: string;
  tags: { name: string }[];
  create: { isPending: boolean; mutate: (input: { name: string; color: string }, options: { onSuccess: () => void; onError: (err: unknown) => void }) => void };
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(TAG_SWATCHES[0]);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  const taken = tags.some((t) => t.name.trim().toLowerCase() === trimmed.toLowerCase());

  return (
    <AddPopover label={label}>
      {(close) => (
        <form
          className="space-y-2"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!trimmed || taken) return;
            setError(null);
            create.mutate(
              { name: trimmed, color },
              {
                onSuccess: () => {
                  setName("");
                  close();
                },
                onError: (err) => setError(errorMessage(err)),
              },
            );
          }}
        >
          <input autoFocus className="input" aria-label="Tag name" placeholder="New tag name" maxLength={TAG_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
          <SwatchPicker value={color} onChange={setColor} label="Tag colour" />
          {taken && <p className="text-xs text-amber-300">A tag with that name already exists.</p>}
          {error && <p className="text-xs text-rose-300">{error}</p>}
          <Button type="submit" variant="primary" className="w-full justify-center py-1.5 text-xs" disabled={!trimmed || taken || create.isPending}>
            Create tag
          </Button>
        </form>
      )}
    </AddPopover>
  );
}

/** Adds a workspace user to the project in line, with a role. */
export function AddMemberButton({ projectId, memberIds }: { projectId: number; memberIds: readonly number[] }) {
  const { data: users = [] } = useUsers();
  const add = useAddMember(projectId);
  const [userId, setUserId] = useState<number | "">("");
  const [role, setRole] = useState<ProjectRole>("editor");
  const candidates = users.filter((u) => u.isActive && !memberIds.includes(u.id));

  return (
    <AddPopover label="Add a member to the project" align="right">
      {(close) => (
        <form
          className="space-y-2"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (userId === "") return;
            add.mutate(
              { userId, role },
              {
                onSuccess: () => {
                  setUserId("");
                  close();
                },
              },
            );
          }}
        >
          {candidates.length === 0 ? (
            <p className="text-xs text-zinc-400">Everyone in the workspace is already on this project. New people are invited from Settings.</p>
          ) : (
            <>
              <select aria-label="Person" className="input block w-full" value={userId} onChange={(e) => setUserId(e.target.value ? Number(e.target.value) : "")}>
                <option value="">Add someone…</option>
                {candidates.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName}
                  </option>
                ))}
              </select>
              <select aria-label="Role" className="input block w-full" value={role} onChange={(e) => setRole(e.target.value as ProjectRole)}>
                <option value="viewer">Viewer</option>
                <option value="editor">Editor</option>
                <option value="admin">Admin</option>
              </select>
              <Button type="submit" variant="primary" className="w-full justify-center py-1.5 text-xs" disabled={userId === "" || add.isPending}>
                Add to project
              </Button>
            </>
          )}
          <ErrorText error={add.error} />
        </form>
      )}
    </AddPopover>
  );
}
