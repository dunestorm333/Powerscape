/** Fills each person's My board, with a "Someday" column on a couple of them. */
import { ensurePersonalProject } from "../../../src/services/personalBoardService.js";
import { createPhase } from "../../../src/services/phaseService.js";
import { createTask, updateTask } from "../../../src/services/taskService.js";
import type { SeedContext } from "../context.js";
import { personalTasks } from "../data/boards.js";
import { peopleKeys } from "../data/people.js";
import type { TagTask } from "./tags.js";

export async function seedPersonalBoards({ sql, person }: SeedContext, tagTask: TagTask): Promise<void> {
  for (const key of peopleKeys) {
    const user = person(key);
    const boardId = await ensurePersonalProject(sql, user.row);
    const [phase] = await sql<{ id: number }[]>`
      SELECT id FROM project_phases WHERE project_id = ${boardId} ORDER BY order_index, id LIMIT 1`;
    for (const task of personalTasks[key]) {
      const created = await createTask(sql, user.row, boardId, {
        phaseId: phase!.id,
        title: task.title,
        ownerId: user.id,
        status: task.status,
      });
      if (task.pinned) await updateTask(sql, user.row, created.task.id, { isPinned: true });
      await tagTask(user.row, created.task.id, task.tags, [], true);
    }
  }

  // A couple of boards have a second column for things that can wait.
  for (const key of ["ada", "grace"] as const) {
    const user = person(key);
    const boardId = await ensurePersonalProject(sql, user.row);
    const someday = await createPhase(sql, user.row, boardId, { name: "Someday" });
    const title = key === "ada" ? "Learn the new analytics tool" : "Clean up the old component docs";
    const created = await createTask(sql, user.row, boardId, {
      phaseId: someday.id,
      title,
      ownerId: user.id,
      status: "todo",
    });
    await tagTask(user.row, created.task.id, key === "ada" ? ["data"] : ["design", "docs"], [], true);
  }
}
