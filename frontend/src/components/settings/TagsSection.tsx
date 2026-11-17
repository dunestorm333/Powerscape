import { Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../../api/client";
import { filterTags } from "../../lib/tags";
import { useMe } from "../../queries/useAuth";
import { useCreateTag, useDeleteTag, useTags, useUpdateTag } from "../../queries/useTags";
import { useUiStore } from "../../stores/uiStore";
import { Button, Field } from "../shared/ui";
import { TagChip } from "../tags/TagChip";
import { SwatchPicker } from "../tags/TagPicker";

/** The shared tag list: everyone adds tags; changing one is for its creator or an admin. Lives on the Profile page. */
export function TagsSection() {
  const me = useMe();
  const { data: tags = [] } = useTags();
  const create = useCreateTag();
  const update = useUpdateTag();
  const remove = useDeleteTag();
  const toast = useUiStore((s) => s.toast);
  const onError = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<string>("#6366f1");
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState({ name: "", color: "" });
  const [confirming, setConfirming] = useState<number | null>(null);

  function add(e: FormEvent) {
    e.preventDefault();
    create.mutate({ name: newName, color: newColor }, { onSuccess: () => setNewName(""), onError });
  }

  function save(e: FormEvent, id: number) {
    e.preventDefault();
    update.mutate({ id, ...draft }, { onSuccess: () => setEditing(null), onError });
  }

  return (
    <section className="card space-y-3">
      <div>
        <h2 className="font-semibold">Tags</h2>
        <p className="text-xs text-zinc-500">
          Shared by everyone. Only the person who created a tag, or an admin, can change or delete it. Deleting a tag removes it from every task.
        </p>
      </div>
      <form onSubmit={add} className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <Field label="New tag">
            <input className="input" required maxLength={40} value={newName} onChange={(e) => setNewName(e.target.value)} />
          </Field>
        </div>
        <SwatchPicker value={newColor} onChange={setNewColor} label="New tag colour" />
        <Button type="submit" variant="primary" className="py-2" disabled={create.isPending || !newName.trim()}>
          Add tag
        </Button>
      </form>
      {tags.length === 0 ? (
        <p className="text-zinc-500">No tags yet.</p>
      ) : (
        <ul className="divide-y divide-zinc-800">
          {filterTags(tags, "").map((tag) => (
            <li key={tag.id} className="py-2">
              {editing === tag.id ? (
                <form onSubmit={(e) => save(e, tag.id)} className="flex flex-wrap items-end gap-3">
                  <div className="min-w-48 flex-1">
                    <Field label={`Name of ${tag.name}`}>
                      <input
                        className="input"
                        required
                        maxLength={40}
                        autoFocus
                        value={draft.name}
                        onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                        onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
                      />
                    </Field>
                  </div>
                  <SwatchPicker value={draft.color} onChange={(color) => setDraft((d) => ({ ...d, color }))} label={`Colour of ${tag.name}`} />
                  <Button type="submit" variant="primary" disabled={update.isPending || !draft.name.trim()}>
                    Save
                  </Button>
                  <Button onClick={() => setEditing(null)}>Cancel</Button>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <TagChip tag={tag} />
                  {confirming === tag.id ? (
                    <div role="alertdialog" aria-label={`Delete ${tag.name}`} className="flex items-center gap-2">
                      <span className="text-xs text-zinc-300">Delete "{tag.name}" and remove it from every task?</span>
                      <Button
                        variant="danger"
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(tag.id, { onSuccess: () => setConfirming(null), onError })}
                      >
                        Delete
                      </Button>
                      <Button onClick={() => setConfirming(null)}>Cancel</Button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setEditing(tag.id);
                          setDraft({ name: tag.name, color: tag.color });
                        }}
                      >
                        Edit<span className="sr-only"> {tag.name}</span>
                      </Button>
                      <Button variant="ghost" aria-label={`Delete tag ${tag.name}`} onClick={() => setConfirming(tag.id)}>
                        <Trash2 size={14} />
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {me.systemRole !== "admin" && tags.length > 0 && (
        <p className="text-xs text-zinc-500">Changes to tags you did not create are refused.</p>
      )}
    </section>
  );
}
