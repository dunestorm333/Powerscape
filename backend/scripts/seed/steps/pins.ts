/**
 * Makes sure everyone has at least one pinned open task. Explicit pins in the data cover most
 * people; this catches anyone a later edit left without one.
 */
import { updateTask } from "../../../src/services/taskService.js";
import type { SeedContext } from "../context.js";
import { peopleKeys } from "../data/people.js";

export async function seedPins({ sql, admin, person }: SeedContext): Promise<void> {
  for (const key of peopleKeys) {
    const user = person(key);
    const [pinned] = await sql<{ id: number }[]>`
      SELECT t.id FROM tasks t JOIN projects p ON p.id = t.project_id
      WHERE t.owner_id = ${user.id} AND t.is_pinned AND t.status <> 'done' AND t.parent_id IS NULL
      LIMIT 1`;
    if (pinned) continue;
    const [candidate] = await sql<{ id: number; personal_owner_id: number | null }[]>`
      SELECT t.id, p.personal_owner_id FROM tasks t JOIN projects p ON p.id = t.project_id
      WHERE t.owner_id = ${user.id} AND t.parent_id IS NULL AND t.status <> 'done'
        AND p.status NOT IN ('completed', 'archived')
      ORDER BY t.project_id, t.phase_id, t.order_index, t.id LIMIT 1`;
    if (!candidate) continue;
    await updateTask(sql, candidate.personal_owner_id === user.id ? user.row : admin, candidate.id, { isPinned: true });
  }
}
