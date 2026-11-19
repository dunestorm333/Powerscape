import type { TaskDTO, UserDTO } from "@powerscape/shared";

/*
 * Who is working on a project, for the roadmap's expanded label: its members with explicit edit
 * rights (editors and admins, owners included), with how many of its tasks each owns. Everyone in
 * the workspace can read a project, so readers and task owners without edit rights are left out,
 * as are deactivated users.
 */

export interface TaskMember {
  id: number;
  name: string;
  tasks: number;
  /** One of the project's owners (shown with a gold border). */
  isOwner: boolean;
}

/** A project member with edit rights: an editor or admin, or an owner. */
export interface ProjectEditor {
  id: number;
  isOwner: boolean;
}

/** Project owners first, then by most tasks, then by name. */
export function taskMembers(
  tasks: readonly Pick<TaskDTO, "ownerId">[],
  users: readonly Pick<UserDTO, "id" | "displayName" | "isActive">[],
  editors: readonly ProjectEditor[],
): TaskMember[] {
  const counts = new Map<number, number>();
  for (const t of tasks) if (t.ownerId !== null) counts.set(t.ownerId, (counts.get(t.ownerId) ?? 0) + 1);
  const byId = new Map(users.map((u) => [u.id, u]));
  const members: TaskMember[] = [];
  for (const { id, isOwner } of editors) {
    const u = byId.get(id);
    if (u?.isActive) members.push({ id, name: u.displayName, tasks: counts.get(id) ?? 0, isOwner });
  }
  return members.sort(
    (a, b) => Number(b.isOwner) - Number(a.isOwner) || b.tasks - a.tasks || a.name.localeCompare(b.name) || a.id - b.id,
  );
}
