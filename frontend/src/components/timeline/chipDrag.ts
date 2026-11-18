import type { ProjectRole } from "@powerscape/shared";

/** A tag or member chip of the roadmap's filter bar, dragged onto a project. */
export interface ChipDrag {
  what: "tag" | "member";
  id: number;
}

export const CHIP_DRAG_TYPE = "application/x-powerscape-project-assign";

type DropTargetProject = { myRole: ProjectRole; status: string };

/** Adding a project tag needs edit rights on the project; adding a member needs the project's admin role. Archived projects are read-only. */
export function canDropOnProject(project: DropTargetProject, what: ChipDrag["what"]): boolean {
  if (project.status === "archived") return false;
  return what === "tag" ? project.myRole !== "viewer" : project.myRole === "admin";
}

/** The chip being dragged, from a drag event's data (the drag state is the source of truth while it is held). */
export function chipFromEvent(e: { dataTransfer: DataTransfer | null }): ChipDrag | null {
  const raw = e.dataTransfer?.getData(CHIP_DRAG_TYPE);
  const [what, id] = raw?.split(":") ?? [];
  return (what === "tag" || what === "member") && Number(id) > 0 ? { what, id: Number(id) } : null;
}
