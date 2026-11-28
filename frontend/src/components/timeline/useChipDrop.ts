import { useQueryClient } from "@tanstack/react-query";
import type { ProjectListItemDTO } from "@powerscape/shared";
import { useRef, useState, type DragEvent } from "react";
import { errorMessage } from "../../api/client";
import { useAddProjectTag, useProjectTags } from "../../queries/useProjectTags";
import { projectKeys, useAddProjectMember } from "../../queries/useProjects";
import type { useUsers } from "../../queries/useTeam";
import type { useUiStore } from "../../stores/uiStore";
import { canDropOnProject, chipFromEvent, type ChipDrag } from "./chipDrag";
import type { DropHandlers, DropState } from "./ProjectRow";

type Toast = ReturnType<typeof useUiStore.getState>["toast"];

/**
 * Dropping a filter-bar chip on a project's label or bar: a Project tags chip tags it, a Members
 * chip adds that person as an editor. `dropFor` gives each project its (cached) drop handlers,
 * `dropState` whether it is a target, or the one under the pointer.
 */
export function useChipDrop({
  byId,
  users,
  chipDrag,
  onChipDrag,
  toast,
}: {
  byId: Map<number, ProjectListItemDTO>;
  users: ReturnType<typeof useUsers>;
  /** The filter-bar chip being dragged, if any. */
  chipDrag: ChipDrag | null;
  onChipDrag: (drag: ChipDrag | null) => void;
  toast: Toast;
}) {
  const projectTags = useProjectTags();
  const qc = useQueryClient();
  const addTag = useAddProjectTag();
  const addMember = useAddProjectMember();
  const [dropOver, setDropOver] = useState<number | null>(null);

  function applyChip(p: ProjectListItemDTO, chip: ChipDrag) {
    if (!canDropOnProject(p, chip.what)) return;
    if (chip.what === "tag") {
      const tag = projectTags.data?.find((t) => t.id === chip.id);
      if (!tag) return;
      if (p.tagIds.includes(tag.id)) {
        toast({ message: `${p.name} already has the tag ${tag.name}` });
        return;
      }
      addTag.mutate(
        { projectId: p.id, tagId: tag.id },
        {
          onSuccess: () => toast({ message: `Tagged ${p.name} with ${tag.name}` }),
          onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
        },
      );
      return;
    }
    const name = users.data?.find((u) => u.id === chip.id)?.displayName ?? "That person";
    const known = qc.getQueryData<{ userId: number }[]>(projectKeys.members(p.id));
    if (chip.id === p.ownerId || known?.some((m) => m.userId === chip.id)) {
      toast({ message: `${name} is already on ${p.name}` });
      return;
    }
    addMember.mutate(
      { projectId: p.id, userId: chip.id },
      {
        onSuccess: () => toast({ message: `Added ${name} to ${p.name} as an editor` }),
        onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
      },
    );
  }

  // The handlers are cached per project and read the latest state through a ref.
  const latest = useRef({ chipDrag, byId, applyChip });
  latest.current = { chipDrag, byId, applyChip };

  const dropCache = useRef(new Map<number, DropHandlers>());
  const dropFor = (id: number): DropHandlers => {
    let h = dropCache.current.get(id);
    if (h) return h;
    const accepts = (e: { dataTransfer: DataTransfer | null }) => {
      const chip = latest.current.chipDrag ?? chipFromEvent(e);
      const p = latest.current.byId.get(id);
      return chip && p && canDropOnProject(p, chip.what) ? { chip, p } : null;
    };
    const over = (e: DragEvent) => {
      if (!accepts(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setDropOver(id);
    };
    h = {
      onDragEnter: over,
      onDragOver: over,
      onDragLeave: (e) => {
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
        setDropOver((o) => (o === id ? null : o));
      },
      onDrop: (e) => {
        const hit = accepts(e);
        setDropOver(null);
        if (!hit) return;
        e.preventDefault();
        onChipDrag(null);
        latest.current.applyChip(hit.p, hit.chip);
      },
    };
    dropCache.current.set(id, h);
    return h;
  };
  const dropState = (p: ProjectListItemDTO): DropState =>
    !chipDrag || !canDropOnProject(p, chipDrag.what) ? "none" : dropOver === p.id ? "over" : "target";

  return { dropFor, dropState };
}
