/** The "Default" workspace's shared backlog. */
import { createBacklogTask } from "../../../src/services/backlogService.js";
import type { SeedContext } from "../context.js";
import { backlogTasks } from "../data/boards.js";
import type { TagTask } from "./tags.js";

export async function seedBacklog({ sql, admin, person, defaultWorkspace }: SeedContext, tagTask: TagTask): Promise<void> {
  for (const task of backlogTasks) {
    const created = await createBacklogTask(sql, admin, defaultWorkspace, {
      title: task.title,
      ownerId: task.owner ? person(task.owner).id : null,
    });
    await tagTask(admin, created.id, task.tags);
  }
}
