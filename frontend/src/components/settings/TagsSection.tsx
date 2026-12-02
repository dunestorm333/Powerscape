import { Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../../api/client";
import type { TagDTO } from "@powerscape/shared";
import { filterTags } from "../../lib/tags";
import { useCurrentWorkspace, useIsWorkspaceAdmin } from "../../queries/useWorkspaces";
import { useCreateProjectTag, useDeleteProjectTag, useProjectTags, useUpdateProjectTag } from "../../queries/useProjectTags";
import { useCreateTag, useDeleteTag, useTags, useUpdateTag } from "../../queries/useTags";
import { useUiStore } from "../../stores/uiStore";
import { Button, Field } from "../shared/ui";
import { TagChip } from "../tags/TagChip";
import { SwatchPicker } from "../tags/TagPicker";

interface TagListProps {
  /**
   * "task" or "project" (the current workspace's lists), or "personal" (the user's own task tags
   * for Personal Board): names the section and what deleting a tag removes it from.
   */
  kind: "task" | "project" | "personal";
  tags: TagDTO[];
  create: { mutate: (input: { name: string; color: string }, options: { onSuccess: () => void; onError: (err: unknown) => void }) => void; isPending: boolean };
  update: { mutate: (input: { id: number; name: string; color: string }, options: { onSuccess: () => void; onError: (err: unknown) => void }) => void; isPending: boolean };
  remove: { mutate: (id: number, options: { onSuccess: () => void; onError: (err: unknown) => void }) => void; isPending: boolean };
}

/** The current workspace's task tag list: everyone adds tags; changing one is for its creator or an admin. Lives on Settings' Tags tab. */
export function TagsSection() {
  const { data: tags = [] } = useTags("workspace");
  return <TagList kind="task" tags={tags} create={useCreateTag("workspace")} update={useUpdateTag()} remove={useDeleteTag()} />;
}

/** The user's personal task tags, which Personal Board's tasks and filters use. */
export function PersonalTagsSection() {
  const { data: tags = [] } = useTags("personal");
  return <TagList kind="personal" tags={tags} create={useCreateTag("personal")} update={useUpdateTag()} remove={useDeleteTag()} />;
}

/** The same list for project tags, which a project takes its colour from. */
export function ProjectTagsSection() {
  const { data: tags = [] } = useProjectTags();
  return <TagList kind="project" tags={tags} create={useCreateProjectTag()} update={useUpdateProjectTag()} remove={useDeleteProjectTag()} />;
}

/**
 * The height of a text input (`.input`), so the swatches and buttons beside a name field line up
 * with it: the swatches are centred on the field rather than sitting on its bottom edge.
 */
const FIELD_HEIGHT = "h-[38px]";
const FIELD_ROW = `flex min-h-[38px] items-center`;

const SECTION_TITLE: Record<TagListProps["kind"], string> = { task: "Task tags", project: "Project tags", personal: "Personal Board tags" };

function TagList({ kind, tags, create, update, remove }: TagListProps) {
  const isWorkspaceAdmin = useIsWorkspaceAdmin();
  const current = useCurrentWorkspace();
  const title = SECTION_TITLE[kind];
  const lower = kind === "project" ? "project" : "task";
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
    <section className="card space-y-3" aria-label={title}>
      <div className="min-w-0">
        <h2 className="font-semibold">{title}</h2>
        <p className="text-xs wrap-anywhere text-zinc-500">
          {kind === "personal" ? (
            <>
              Your own task tags, used by the tasks on the Personal Board. Only you see them. A task moved onto the Personal Board takes the personal tag of the same
              name as each of its tags, and one moved into a workspace takes that workspace's tag of the same name.
            </>
          ) : (
            <>
              Shared by everyone in {current ? current.name : "the current workspace"}. Only the person who created a tag, or an admin, can change or
              delete it. Deleting a tag removes it from every {lower}.
              {kind === "project" && " A project takes its colour from its primary tag."}
            </>
          )}
        </p>
      </div>
      <form onSubmit={add} className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <Field label={`New ${lower} tag`}>
            <input className="input" required maxLength={40} value={newName} onChange={(e) => setNewName(e.target.value)} />
          </Field>
        </div>
        <div className={FIELD_ROW}>
          <SwatchPicker value={newColor} onChange={setNewColor} label={`New ${lower} tag colour`} />
        </div>
        <Button type="submit" variant="primary" className={FIELD_HEIGHT} disabled={create.isPending || !newName.trim()}>
          Add {lower} tag
        </Button>
      </form>
      {tags.length === 0 ? (
        <p className="text-zinc-500">No {lower} tags yet.</p>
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
                  <div className={FIELD_ROW}>
                    <SwatchPicker value={draft.color} onChange={(color) => setDraft((d) => ({ ...d, color }))} label={`Colour of ${tag.name}`} />
                  </div>
                  <Button type="submit" variant="primary" className={FIELD_HEIGHT} disabled={update.isPending || !draft.name.trim()}>
                    Save
                  </Button>
                  <Button className={FIELD_HEIGHT} onClick={() => setEditing(null)}>
                    Cancel
                  </Button>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <TagChip tag={tag} />
                  {confirming === tag.id ? (
                    <div role="alertdialog" aria-label={`Delete ${tag.name}`} className="flex items-center gap-2">
                      <span className="text-xs text-zinc-300">Delete "{tag.name}" and remove it from every {lower}?</span>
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
                      <Button variant="ghost" aria-label={`Delete ${lower} tag ${tag.name}`} onClick={() => setConfirming(tag.id)}>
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
      {kind !== "personal" && !isWorkspaceAdmin && tags.length > 0 && (
        <p className="text-xs text-zinc-500">Members can only change or delete {lower} tags they created.</p>
      )}
    </section>
  );
}
