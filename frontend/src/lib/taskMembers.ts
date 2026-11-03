import type { TaskDTO, UserDTO } from "@powerscape/shared";

/*
 * Who is working on a project, for the roadmap's expanded label: its owners plus the distinct
 * owners of its tasks, with how many tasks each owns. Deactivated users are left out.
 */

export interface TaskMember {
  id: number;
  name: string;
  tasks: number;
  /** One of the project's owners (shown with a gold border). */
  isOwner: boolean;
}

/** Project owners first, then by most tasks, then by name. */
export function taskMembers(
  tasks: readonly Pick<TaskDTO, "ownerId">[],
  users: readonly Pick<UserDTO, "id" | "displayName" | "isActive">[],
  ownerIds: readonly number[] = [],
): TaskMember[] {
  const counts = new Map<number, number>();
  for (const t of tasks) if (t.ownerId !== null) counts.set(t.ownerId, (counts.get(t.ownerId) ?? 0) + 1);
  for (const id of ownerIds) if (!counts.has(id)) counts.set(id, 0);
  const owners = new Set(ownerIds);
  const byId = new Map(users.map((u) => [u.id, u]));
  const members: TaskMember[] = [];
  for (const [id, n] of counts) {
    const u = byId.get(id);
    if (u?.isActive) members.push({ id, name: u.displayName, tasks: n, isOwner: owners.has(id) });
  }
  return members.sort(
    (a, b) => Number(b.isOwner) - Number(a.isOwner) || b.tasks - a.tasks || a.name.localeCompare(b.name) || a.id - b.id,
  );
}
