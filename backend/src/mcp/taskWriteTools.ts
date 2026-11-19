import { z } from "zod";
import { colorTag, subscriberRole, TASK_STATUS_LABEL, tagName, taskCreateSchema, taskLinkSchema, taskUpdateSchema, type TaskDTO } from "@powerscape/shared";
import type { DB, Tx } from "../db/postgres.js";
import { archiveTask, restoreTask } from "../services/archiveService.js";
import { linkSubtasks, unlinkSubtasks } from "../services/linkedSubtasksService.js";
import { taskDTO } from "../services/phaseService.js";
import { moveToTeamBoard } from "../services/teamBoardService.js";
import { requireWorkspace } from "../services/workspaceService.js";
import { removeTaskSubscriber, setTaskSubscriber, type TaskSubscriberResult } from "../services/subscriberService.js";
import { resolveTagNames, setTaskTags, SUBTASK_TAGS, type ResolvedTagNames } from "../services/tagService.js";
import { badRequest } from "../errors.js";
import { createTask, nestTask, promoteTask, updateTask, type TaskResultDTO } from "../services/taskService.js";
import { guarded } from "./guard.js";
import { defineTool, type Tool, type ToolContext } from "./registry.js";
import { loadNames } from "./shape.js";
import { confirmationInput, describe, id, shaped, shapePhaseBrief, shapeTask } from "./writeShared.js";

/**
 * The task write tools: create and update tasks and sub-tasks, nest and promote,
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

/**
 * Tags given to a task tool: existing ones by id, and by name, where a name matching an existing
 * tag (regardless of case) reuses it and any other name creates the tag.
 */
const tagInputs = {
  tagIds: z.array(id).max(20).optional().describe("Existing tag ids from list_tags"),
  tags: z
    .array(z.object({ name: tagName, color: colorTag.optional().describe("Hex colour like #6366f1, only used if the tag is created") }).strict())
    .max(20)
    .optional()
    .describe(
      "Tags by name. Call list_tags first and prefer the workspace's existing tags: a name matching one (regardless of case) reuses it. A name with no match creates a new tag, so only give one when a new tag is genuinely needed.",
    ),
};

interface TagInputs {
  tagIds?: number[] | undefined;
  tags?: { name: string; color?: string | undefined }[] | undefined;
}

const NO_TAGS: ResolvedTagNames = { tagIds: [], reused: [], created: [] };

/** The ids a call's tags come to, creating named tags that don't exist yet. */
async function resolveTagInputs(tx: Tx, ctx: ToolContext, projectId: number, input: TagInputs): Promise<ResolvedTagNames & { all: number[] }> {
  const named = input.tags?.length ? await resolveTagNames(tx, ctx.user, projectId, input.tags) : NO_TAGS;
  return { ...named, all: [...new Set([...(input.tagIds ?? []), ...named.tagIds])] };
}

/** Which named tags were reused and which created, for a result. */
const tagReport = (r: ResolvedTagNames) => ({
  reused: r.reused.map((t) => ({ id: t.id, name: t.name })),
  created: r.created.map((t) => ({ id: t.id, name: t.name, color: t.color })),
});

async function describeTagInputs(db: DB, input: TagInputs): Promise<string> {
  const parts = [...(input.tagIds?.length ? [await tagNames(db, input.tagIds)] : []), ...(input.tags ?? []).map((t) => t.name)];
  return parts.join(", ");
}

const createTaskTool = defineTool({
  name: "create_task",
  description: describe(
    "Creates a task in a phase (or a sub-task with parentId), on a project, your My board or the backlog; owner defaults to you, and giving it to someone else notifies them. Top-level tasks can be tagged here (sub-tasks have no tags); call list_tags first and reuse existing tags.",
  ),
  input: z
    .object({ projectId: id.describe("Project id (your My board's and the backlog's ids work too)"), ...taskCreateSchema.shape, ...tagInputs, ...confirmationInput })
    .strict(),
  readOnly: false,
  handler: async (ctx, { projectId, confirmation, tagIds, tags, ...body }) => {
    const tagged = (tagIds?.length ?? 0) + (tags?.length ?? 0) > 0;
    if (tagged && body.parentId !== undefined) throw badRequest(SUBTASK_TAGS);
    const taggedWith = tagged ? ` with the tags ${await describeTagInputs(ctx.db, { tagIds, tags })}` : "";
    let resolved = NO_TAGS;
    return shaped(
      await guarded({
        ctx,
        tool: "create_task",
        input: { projectId, confirmation, tagIds, tags, ...body },
        change: body.parentId === undefined ? `Create the task “${body.title}”${taggedWith}.` : `Add the sub-task “${body.title}” to task ${body.parentId}.`,
        tasks: async () => (body.parentId === undefined ? [] : [body.parentId]),
        run: async (tx) => {
          const created = await createTask(tx, ctx.user, projectId, body);
          if (!tagged) return created;
          const r = await resolveTagInputs(tx, ctx, projectId, { tagIds, tags });
          resolved = r;
          const task = await setTaskTags(tx, ctx.user, created.task.id, { tagIds: r.all });
          return { ...created, task };
        },
      }),
      async (r) => ({ ...(await taskResult(ctx, r)), ...(tagged ? { tags: tagReport(resolved) } : {}) }),
    );
  },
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
    "Makes a task a sub-task of another top-level task on the same board (In progress and Review become To do; its reminder and own sub-tasks are dropped; its tags are kept as keptTags, inert until it is promoted), or moves a sub-task to another task's list.",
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
  description: describe(
    "Replaces a top-level task's tags (sub-tasks have no tags; they are matched through their parent's). Call list_tags first and prefer existing tags: pass their ids in tagIds, or their names in tags, where a name matching an existing tag (regardless of case) reuses it. A name with no match creates that tag (with an optional colour) for the workspace, so give a new name only when a new tag is genuinely needed. Both lists empty removes every tag. The result says which tags were reused and which were created.",
  ),
  input: z.object({ taskId, ...tagInputs, ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, tagIds, tags }) => {
    const wanted = await describeTagInputs(ctx.db, { tagIds, tags });
    let resolved = NO_TAGS;
    return shaped(
      await guarded({
        ctx,
        tool: "set_task_tags",
        input: { taskId: tid, confirmation, tagIds, tags },
        change: wanted === "" ? "Remove every tag." : `Set the tags to ${wanted}.`,
        tasks: async () => [tid],
        run: async (tx) => {
          const [task] = await tx<{ project_id: number; parent_id: number | null }[]>`SELECT project_id, parent_id FROM tasks WHERE id = ${tid}`;
          if (task?.parent_id != null && wanted !== "") throw badRequest(SUBTASK_TAGS);
          const r = task ? await resolveTagInputs(tx, ctx, task.project_id, { tagIds, tags }) : { ...NO_TAGS, all: tagIds ?? [] };
          resolved = r;
          return setTaskTags(tx, ctx.user, tid, { tagIds: r.all });
        },
      }),
      async (r: TaskDTO & { batchId: string | null }) => ({ task: await shapeTask(ctx.db, r), batchId: r.batchId, tags: tagReport(resolved) }),
    );
  },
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

const moveToTeamBoardTool = defineTool({
  name: "move_to_team_board",
  description: describe(
    "Moves a task (with its sub-tasks; a sub-task alone becomes a top-level task) onto its workspace's Team board, to the end of column phaseId (default: the first). It keeps its owner when that person is in the workspace, else you become its owner; tags of My board become the workspace's tags of the same name. A task from another workspace goes through My board first. Undoable in the app.",
  ),
  input: z
    .object({
      taskId,
      phaseId: id.optional().describe("The Team board column it lands in (get_team_board); the first by default"),
      workspaceId: id.optional().describe("The workspace (list_workspaces); your current one when omitted"),
      ...confirmationInput,
    })
    .strict(),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, workspaceId, phaseId }) =>
    shaped(
      await guarded({
        ctx,
        tool: "move_to_team_board",
        input: { taskId: tid, confirmation, workspaceId, phaseId },
        change: `Move task ${tid} with its sub-tasks to the Team board.`,
        tasks: async () => [tid],
        run: async (tx) => moveToTeamBoard(tx, ctx.user, tid, await requireWorkspace(tx, ctx.user, workspaceId), phaseId === undefined ? {} : { phaseId }),
      }),
      async (r) => ({ task: await shapeTask(ctx.db, await taskDTO(ctx.db, tid)), batchId: r.batchId }),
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
  moveToTeamBoardTool,
  archiveTaskTool,
  restoreTaskTool,
];
