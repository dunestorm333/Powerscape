import { z } from "zod";
import { subscriberRole, TASK_STATUS_LABEL, tagSetSchema, taskCreateSchema, taskLinkSchema, taskUpdateSchema, type TaskDTO } from "@powerscape/shared";
import type { DB, Tx } from "../db/postgres.js";
import { archiveTask, restoreTask } from "../services/archiveService.js";
import { linkSubtasks, unlinkSubtasks } from "../services/linkedSubtasksService.js";
import { taskDTO } from "../services/phaseService.js";
import { removeTaskSubscriber, setTaskSubscriber, type TaskSubscriberResult } from "../services/subscriberService.js";
import { setTaskTags } from "../services/tagService.js";
import { createTask, nestTask, promoteTask, updateTask, type TaskResultDTO } from "../services/taskService.js";
import { guarded } from "./guard.js";
import { defineTool, type Tool, type ToolContext } from "./registry.js";
import { loadNames } from "./shape.js";
import { confirmationInput, describe, id, shaped, shapePhaseBrief, shapeTask } from "./writeShared.js";

/**
 * The task write tools (Phase 6.16): create and update tasks and sub-tasks, nest and promote,
 * tags, links, subscriber overrides, archive and restore. Each wraps the app's own service in
 * `guarded`, naming the tasks it works on, so a change to a task another user owns is applied only
 * once the key's user has approved a summary of it (see `guard.ts`). Own and unowned tasks need
 * no approval.
 */

const taskId = id.describe("Task id (from list_tasks, get_task or search)");

/** The parts of a task update, in words, for an approval summary. */
async function describePatch(db: DB, patch: z.output<typeof taskUpdateSchema>): Promise<string> {
  const names = await loadNames(db, { users: [patch.ownerId ?? null], phases: patch.phaseId === undefined ? [] : [patch.phaseId] });
  const parts: string[] = [];
  if (patch.title !== undefined) parts.push(`title to “${patch.title}”`);
  if (patch.description !== undefined) parts.push("the description");
  if (patch.status !== undefined) parts.push(`status to ${TASK_STATUS_LABEL[patch.status]}`);
  if (patch.ownerId !== undefined) parts.push(patch.ownerId === null ? "owner to nobody (unowned)" : `owner to ${names.user(patch.ownerId)!.name}`);
  if (patch.isPinned !== undefined) parts.push(patch.isPinned ? "pinned" : "unpinned");
  if (patch.reminderAt !== undefined) parts.push(patch.reminderAt === null ? "reminder cleared" : `reminder to ${patch.reminderAt}`);
  if (patch.phaseId !== undefined) parts.push(`phase to ${names.phase(patch.phaseId).name}`);
  if (patch.orderIndex !== undefined) parts.push(`position to ${patch.orderIndex + 1}`);
  return parts.length === 0 ? "No change." : `Set ${parts.join(", ")}.`;
}

/** A task write's result: the task as it is now, the batch to undo, and the phases it touched. */
async function taskResult(ctx: ToolContext, r: Pick<TaskResultDTO, "task" | "batchId" | "phases">) {
  return { task: await shapeTask(ctx.db, r.task), batchId: r.batchId, phases: r.phases.map(shapePhaseBrief) };
}

async function tagNames(db: DB, tagIds: readonly number[]): Promise<string> {
  const names = await loadNames(db, { tags: tagIds });
  return tagIds.map((t) => names.tag(t).name || `#${t}`).join(", ");
}

const parentOf = async (tx: Tx, tid: number): Promise<number[]> => {
  const [row] = await tx<{ parent_id: number | null }[]>`SELECT parent_id FROM tasks WHERE id = ${tid}`;
  return row?.parent_id != null ? [row.parent_id] : [];
};

const createTaskTool = defineTool({
  name: "create_task",
  description: describe(
    "Creates a task in a phase (or a sub-task with parentId), on a project, your My board or the backlog; owner defaults to you, and giving it to someone else notifies them.",
  ),
  input: z.object({ projectId: id.describe("Project id (your My board's and the backlog's ids work too)"), ...taskCreateSchema.shape, ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, { projectId, confirmation, ...body }) =>
    shaped(
      await guarded({
        ctx,
        tool: "create_task",
        input: { projectId, confirmation, ...body },
        change: body.parentId === undefined ? `Create the task “${body.title}”.` : `Add the sub-task “${body.title}” to task ${body.parentId}.`,
        tasks: async () => (body.parentId === undefined ? [] : [body.parentId]),
        run: (tx) => createTask(tx, ctx.user, projectId, body),
      }),
      (r) => taskResult(ctx, r),
    ),
});

const updateTaskTool = defineTool({
  name: "update_task",
  description: describe(
    "Updates a task or sub-task: title, description, status, owner, pin, reminder (top-level tasks; null clears it), phase or position. Reminders on your own tasks need no approval.",
  ),
  input: z.object({ taskId, ...taskUpdateSchema.shape, ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, ...patch }) =>
    shaped(
      await guarded({
        ctx,
        tool: "update_task",
        input: { taskId: tid, confirmation, ...patch },
        change: await describePatch(ctx.db, patch),
        tasks: async () => [tid],
        run: (tx) => updateTask(tx, ctx.user, tid, patch),
      }),
      (r) => taskResult(ctx, r),
    ),
});

const { orderIndex: _orderIndex, ...bulkFields } = taskUpdateSchema.shape;

const updateTasksTool = defineTool({
  name: "update_tasks",
  description: describe(
    "Applies the same change (status, owner, pin, reminder, phase, title or description) to several tasks at once; other users' tasks among them are summarised as one approval, grouped by owner.",
  ),
  input: z
    .object({
      taskIds: z.array(id).min(1).max(100).describe("The tasks to change (each in a project you can edit)"),
      changes: z.object(bulkFields).strict().describe("The fields to set on every one of them"),
      ...confirmationInput,
    })
    .strict(),
  readOnly: false,
  handler: async (ctx, input) => {
    const ids = [...new Set(input.taskIds)];
    return shaped(
      await guarded({
        ctx,
        tool: "update_tasks",
        input,
        change: `${await describePatch(ctx.db, input.changes)} (on ${ids.length} ${ids.length === 1 ? "task" : "tasks"})`,
        tasks: async () => ids,
        run: async (tx) => {
          const results = [];
          for (const tid of ids) results.push(await updateTask(tx, ctx.user, tid, input.changes));
          return results;
        },
      }),
      async (results) => {
        const names = await loadNames(ctx.db, { users: results.map((r) => r.task.ownerId) });
        return {
          tasks: results.map((r) => ({ id: r.task.id, title: r.task.title, status: r.task.status, owner: names.user(r.task.ownerId), reminderAt: r.task.reminderAt })),
          batchIds: results.map((r) => r.batchId),
        };
      },
    );
  },
});

const nestTaskTool = defineTool({
  name: "nest_task",
  description: describe(
    "Makes a task a sub-task of another top-level task on the same board (In progress and Review become To do; its reminder, pin and own sub-tasks are dropped), or moves a sub-task to another task's list.",
  ),
  input: z
    .object({
      taskId: taskId.describe("The task to nest"),
      parentId: id.describe("The top-level task it goes under"),
      orderIndex: z.number().int().min(0).optional().describe("Position among the parent's sub-tasks (default: last)"),
      ...confirmationInput,
    })
    .strict(),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, ...body }) =>
    shaped(
      await guarded({
        ctx,
        tool: "nest_task",
        input: { taskId: tid, confirmation, ...body },
        change: `Make task ${tid} a sub-task of task ${body.parentId}.`,
        tasks: async () => [tid, body.parentId],
        run: (tx) => nestTask(tx, ctx.user, tid, body),
      }),
      (r) => taskResult(ctx, r),
    ),
});

const promoteTaskTool = defineTool({
  name: "promote_task",
  description: describe("Promotes a sub-task to a top-level task: right after its former parent, or in phaseId at orderIndex."),
  input: z
    .object({
      taskId: taskId.describe("The sub-task to promote"),
      phaseId: id.optional().describe("The phase it lands in (default: its parent's)"),
      orderIndex: z.number().int().min(0).optional().describe("Position among that phase's top-level tasks"),
      ...confirmationInput,
    })
    .strict(),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, ...body }) =>
    shaped(
      await guarded({
        ctx,
        tool: "promote_task",
        input: { taskId: tid, confirmation, ...body },
        change: `Promote sub-task ${tid} to a top-level task.`,
        tasks: async (tx) => [tid, ...(await parentOf(tx, tid))],
        run: (tx) => promoteTask(tx, ctx.user, tid, body),
      }),
      (r) => taskResult(ctx, r),
    ),
});

const setTaskTagsTool = defineTool({
  name: "set_task_tags",
  description: describe("Replaces a task's tags with the given tag ids (an empty list removes them all); list_tags gives the ids."),
  input: z.object({ taskId, ...tagSetSchema.shape, ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, tagIds }) =>
    shaped(
      await guarded({
        ctx,
        tool: "set_task_tags",
        input: { taskId: tid, confirmation, tagIds },
        change: tagIds.length === 0 ? "Remove every tag." : `Set the tags to ${await tagNames(ctx.db, tagIds)}.`,
        tasks: async () => [tid],
        run: (tx) => setTaskTags(tx, ctx.user, tid, { tagIds }),
      }),
      async (r: TaskDTO & { batchId: string | null }) => ({ task: await shapeTask(ctx.db, r), batchId: r.batchId }),
    ),
});

const linkTasksTool = defineTool({
  name: "link_tasks",
  description: describe(
    "Links two top-level tasks on the same board so they share one sub-task list. When both have sub-tasks, mode picks merge (both lists, this task's first) or overwrite (the target's are replaced).",
  ),
  input: z.object({ taskId, ...taskLinkSchema.shape, ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, ...body }) =>
    shaped(
      await guarded({
        ctx,
        tool: "link_tasks",
        input: { taskId: tid, confirmation, ...body },
        change: `Link the sub-tasks of task ${tid} and task ${body.targetId}${body.mode ? ` (${body.mode})` : ""}.`,
        tasks: async () => [tid, body.targetId],
        run: (tx) => linkSubtasks(tx, ctx.user, tid, body),
      }),
      async (r) => ({ task: await shapeTask(ctx.db, r.task), partner: await shapeTask(ctx.db, r.partner), batchId: r.batchId }),
    ),
});

const unlinkTasksTool = defineTool({
  name: "unlink_tasks",
  description: describe("Ends a task's link: it and its partner each keep their own copy of the sub-task list."),
  input: z.object({ taskId, ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, input) =>
    shaped(
      await guarded({
        ctx,
        tool: "unlink_tasks",
        input,
        change: `Unlink the sub-tasks of task ${input.taskId} from its partner.`,
        tasks: async (tx) => {
          const [row] = await tx<{ linked_with_id: number | null }[]>`SELECT linked_with_id FROM tasks WHERE id = ${input.taskId}`;
          return [input.taskId, ...(row?.linked_with_id != null ? [row.linked_with_id] : [])];
        },
        run: (tx) => unlinkSubtasks(tx, ctx.user, input.taskId),
      }),
      async (r) => ({ task: await shapeTask(ctx.db, r.task), partner: await shapeTask(ctx.db, r.partner), batchId: r.batchId }),
    ),
});

async function subscribersResult(ctx: ToolContext, r: TaskSubscriberResult) {
  const names = await loadNames(ctx.db, { users: r.overrides.map((o) => o.userId) });
  return {
    subscribers: r.effective.map((s) => ({ user: { id: s.userId, name: s.displayName }, role: s.role, inherited: s.inherited })),
    overrides: r.overrides.map((o) => ({ id: o.id, user: names.user(o.userId), role: o.role, isExcluded: o.isExcluded })),
    batchId: r.batchId,
  };
}

const setTaskSubscriberTool = defineTool({
  name: "set_task_subscriber",
  description: describe(
    "Sets a task-level subscriber override: a role for a user on this task, or (isExcluded) leaves out a subscriber the task inherits from its project.",
  ),
  input: z
    .object({
      taskId,
      userId: id.describe("The user"),
      isExcluded: z.boolean().default(false).describe("true excludes an inherited project subscriber from this task"),
      role: subscriberRole.optional().describe("Their role on the task (needed unless isExcluded)"),
      ...confirmationInput,
    })
    .strict()
    .refine((v) => v.isExcluded || v.role !== undefined, { message: "Give a role, or isExcluded: true", path: ["role"] }),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, userId, isExcluded, role }) =>
    shaped(
      await guarded({
        ctx,
        tool: "set_task_subscriber",
        input: { taskId: tid, confirmation, userId, isExcluded, role },
        change: isExcluded ? `Exclude user ${userId} from the task's subscribers.` : `Subscribe user ${userId} to the task as ${role}.`,
        tasks: async () => [tid],
        run: (tx) => setTaskSubscriber(tx, ctx.user, tid, isExcluded ? { userId, isExcluded: true } : { userId, isExcluded: false, role: role! }),
      }),
      (r) => subscribersResult(ctx, r),
    ),
});

const removeTaskSubscriberTool = defineTool({
  name: "remove_task_subscriber",
  description: describe("Removes a task-level subscriber override, so the user is back to what the project gives them."),
  input: z.object({ taskId, userId: id.describe("The user whose override goes"), ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, input) =>
    shaped(
      await guarded({
        ctx,
        tool: "remove_task_subscriber",
        input,
        change: `Remove user ${input.userId}'s subscriber override from the task.`,
        tasks: async () => [input.taskId],
        run: (tx) => removeTaskSubscriber(tx, ctx.user, input.taskId, input.userId),
      }),
      (r) => subscribersResult(ctx, r),
    ),
});

const archiveTaskTool = defineTool({
  name: "archive_task",
  description: describe("Archives a top-level task with its sub-tasks (editors); nothing is deleted, and restore_task brings it back. A linked task is unlinked first."),
  input: z.object({ taskId, ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, input) =>
    shaped(
      await guarded({
        ctx,
        tool: "archive_task",
        input,
        change: `Archive task ${input.taskId} with its sub-tasks.`,
        tasks: async () => [input.taskId],
        run: (tx) => archiveTask(tx, ctx.user, input.taskId),
      }),
      async (r) => ({ task: await shapeTask(ctx.db, await taskDTO(ctx.db, input.taskId)), archived: true, batchId: r.batchId }),
    ),
});

const restoreTaskTool = defineTool({
  name: "restore_task",
  description: describe("Restores an archived task (with its sub-tasks) to the end of its phase, as the Archived page does."),
  input: z.object({ taskId, ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, input) =>
    shaped(
      await guarded({
        ctx,
        tool: "restore_task",
        input,
        change: `Restore task ${input.taskId} from the archive.`,
        tasks: async () => [input.taskId],
        run: (tx) => restoreTask(tx, ctx.user, input.taskId),
      }),
      async (r) => ({ task: await shapeTask(ctx.db, await taskDTO(ctx.db, input.taskId)), restored: true, batchId: r.batchId }),
    ),
});

export const taskWriteTools: readonly Tool[] = [
  createTaskTool,
  updateTaskTool,
  updateTasksTool,
  nestTaskTool,
  promoteTaskTool,
  setTaskTagsTool,
  linkTasksTool,
  unlinkTasksTool,
  setTaskSubscriberTool,
  removeTaskSubscriberTool,
  archiveTaskTool,
  restoreTaskTool,
];
