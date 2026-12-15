import { z } from "zod";
import { colorTag, subscriberRole, TASK_PRIORITY_LABEL, TASK_STATUS_LABEL, tagName, taskCreateSchema, taskLinkSchema, taskUpdateSchema, type TaskDTO } from "@powerscape/shared";
import type { DB, Tx } from "../db/postgres.js";
import type { UserRow } from "../services/authService.js";
import { archiveTask, restoreTask } from "../services/archiveService.js";
import { linkSubtasks, unlinkSubtasks } from "../services/linkedSubtasksService.js";
import { taskDTO } from "../services/phaseService.js";
import { moveTaskOnTeamBoard, moveToTeamBoard } from "../services/teamBoardService.js";
import { moveToBacklog } from "../services/backlogService.js";
import { moveToBoard, moveToRoadmap } from "../services/personalBoardService.js";
import { requireWorkspace } from "../services/workspaceService.js";
import { removeTaskSubscriber, setTaskSubscriber, type TaskSubscriberResult } from "../services/subscriberService.js";
import { resolveTagNames, setTaskTags, SUBTASK_TAGS, type ResolvedTagNames } from "../services/tagService.js";
import { badRequest } from "../errors.js";
import { createTask, nestTask, promoteTask, SUBTASK_PRIORITY, updateTask, type TaskResultDTO } from "../services/taskService.js";
import { guarded } from "./guard.js";
import { defineTool, type Tool, type ToolContext } from "./registry.js";
import { loadNames, namesForTasks } from "./shape.js";
import { addBlocker, removeBlocker, removePhaseBlocker } from "../services/taskBlockerService.js";
import { confirmationInput, describe as describeTool, id, resolveUser, shaped, shapePhaseBrief, shapeTask, userRef } from "./writeShared.js";

/** Every task tool can touch other users' tasks, so each description carries the approval rule. */
const describe = (line: string) => describeTool(line, { approval: true });

/**
 * The task write tools: create and update tasks and sub-tasks, nest and promote,
 * tags, links, subscriber overrides, archive and restore. Each wraps the app's own service in
 * `guarded`, naming the tasks it works on, so a change to a task another user owns is applied only
 * once the key's user has approved a summary of it (see `guard.ts`). Own and unowned tasks need
 * no approval.
 */

const taskId = id.describe("Task id (from list_tasks, get_task or search)");

/** Task and sub-task descriptions are Markdown, which the app renders. */
const MARKDOWN =
  "Markdown, shown formatted in the app: use headings, bullet points, **bold**, `code` and ``` code blocks where they make it clearer; a short line needs none. Separate steps or pieces of work belong in sub-tasks, not a - [ ] checklist here.";
const createDescription = taskCreateSchema.shape.description.describe(`The description: ${MARKDOWN}`);

/** A task update's fields, with "me" accepted for the owner. */
const updateShape = {
  ...taskUpdateSchema.shape,
  priority: taskUpdateSchema.shape.priority.describe('"low", "medium" or "high"; null clears it. Top-level tasks only'),
  description: taskUpdateSchema.shape.description.describe(`The whole new description: ${MARKDOWN}`),
  ownerId: userRef.nullable().optional().describe('The owner: a user id, "me", or null for nobody'),
};
const { orderIndex: _orderIndex, ...bulkShape } = updateShape;

type Patch = z.output<typeof taskUpdateSchema>;

/** A patch as given, with "me" resolved to the key's user. */
function resolvePatch(user: UserRow, patch: Omit<Patch, "ownerId"> & { ownerId?: number | "me" | null | undefined }): Patch {
  const { ownerId, ...rest } = patch;
  return { ...rest, ...(ownerId === undefined ? {} : { ownerId: resolveUser(user, ownerId) }) };
}

/** The parts of a task update, in words, for an approval summary. */
async function patchParts(db: DB, patch: Patch): Promise<string[]> {
  const names = await loadNames(db, { users: [patch.ownerId ?? null], phases: patch.phaseId === undefined ? [] : [patch.phaseId] });
  const parts: string[] = [];
  if (patch.title !== undefined) parts.push(`title to “${patch.title}”`);
  if (patch.description !== undefined) parts.push("the description");
  if (patch.status !== undefined) parts.push(`status to ${TASK_STATUS_LABEL[patch.status]}`);
  if (patch.priority !== undefined) parts.push(patch.priority === null ? "priority cleared" : `priority to ${TASK_PRIORITY_LABEL[patch.priority]}`);
  if (patch.ownerId !== undefined) parts.push(patch.ownerId === null ? "owner to nobody (unowned)" : `owner to ${names.user(patch.ownerId)!.name}`);
  if (patch.isPinned !== undefined) parts.push(patch.isPinned ? "pinned" : "unpinned");
  if (patch.reminderAt !== undefined) parts.push(patch.reminderAt === null ? "reminder cleared" : `reminder to ${patch.reminderAt}`);
  if (patch.phaseId !== undefined) parts.push(`phase to ${names.phase(patch.phaseId).name}`);
  if (patch.orderIndex !== undefined) parts.push(`position to ${patch.orderIndex + 1}`);
  return parts.length === 0 ? [] : [`set ${parts.join(", ")}`];
}

const sentence = (parts: readonly string[]) => (parts.length === 0 ? "No change." : `${parts.join("; ").replace(/^./, (c) => c.toUpperCase())}.`);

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

// ---- Tags ----

const tagByName = z.object({ name: tagName, color: colorTag.optional().describe("Hex colour like #6366f1, only used if the tag is created") }).strict();

const TAG_NAMES = "A name matching one of the workspace's tags (regardless of case) reuses it; any other name creates that tag, so prefer existing names (list_tags).";

/** A task's whole tag set: existing tags by id, and by name. */
const tagInputs = {
  tagIds: z.array(id).max(20).optional().describe("Existing tag ids (list_tags)"),
  tags: z.array(tagByName).max(20).optional().describe(`Tags by name. ${TAG_NAMES}`),
};

/** Tags added to or removed from a task's current ones. */
const tagChangeInputs = {
  addTagIds: z.array(id).max(20).optional().describe("Tag ids to add (top-level tasks only)"),
  addTags: z.array(tagByName).max(20).optional().describe(`Tags to add by name (top-level tasks only). ${TAG_NAMES}`),
  removeTagIds: z.array(id).max(20).optional().describe("Tag ids to remove"),
  removeTags: z.array(tagName).max(20).optional().describe("Tag names to remove (regardless of case); ones the task doesn't carry are ignored"),
};

interface TagInputs {
  tagIds?: number[] | undefined;
  tags?: { name: string; color?: string | undefined }[] | undefined;
}

interface TagChange {
  addTagIds?: number[] | undefined;
  addTags?: { name: string; color?: string | undefined }[] | undefined;
  removeTagIds?: number[] | undefined;
  removeTags?: string[] | undefined;
}

const NO_TAGS: ResolvedTagNames = { tagIds: [], reused: [], created: [] };

const hasTags = (input: TagInputs) => (input.tagIds?.length ?? 0) + (input.tags?.length ?? 0) > 0;
const hasTagChange = (c: TagChange) => (c.addTagIds?.length ?? 0) + (c.addTags?.length ?? 0) + (c.removeTagIds?.length ?? 0) + (c.removeTags?.length ?? 0) > 0;

/** Splits a call's tag change from the rest of its fields. */
function splitTagChange<T extends TagChange>(input: T): { change: TagChange; rest: Omit<T, keyof TagChange> } {
  const { addTagIds, addTags, removeTagIds, removeTags, ...rest } = input;
  return { change: { addTagIds, addTags, removeTagIds, removeTags }, rest };
}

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

const mergeTagReports = (all: readonly ResolvedTagNames[]): ResolvedTagNames => ({
  tagIds: all.flatMap((r) => r.tagIds),
  reused: [...new Map(all.flatMap((r) => r.reused).map((t) => [t.id, t])).values()],
  created: [...new Map(all.flatMap((r) => r.created).map((t) => [t.id, t])).values()],
});

async function describeTagInputs(db: DB, input: TagInputs): Promise<string> {
  const parts = [...(input.tagIds?.length ? [await tagNames(db, input.tagIds)] : []), ...(input.tags ?? []).map((t) => t.name)];
  return parts.join(", ");
}

async function tagChangeParts(db: DB, c: TagChange): Promise<string[]> {
  const added = await describeTagInputs(db, { tagIds: c.addTagIds, tags: c.addTags });
  const removed = [...(c.removeTagIds?.length ? [await tagNames(db, c.removeTagIds)] : []), ...(c.removeTags ?? [])].join(", ");
  return [...(added ? [`add the tags ${added}`] : []), ...(removed ? [`remove the tags ${removed}`] : [])];
}

/** Adds and removes tags on a task's current set. */
async function applyTagChange(tx: Tx, ctx: ToolContext, tid: number, c: TagChange) {
  const current = await taskDTO(tx, tid);
  const adding = (c.addTagIds?.length ?? 0) + (c.addTags?.length ?? 0) > 0;
  if (current.parentId !== null && adding) throw badRequest(SUBTASK_TAGS);
  const resolved = adding ? await resolveTagInputs(tx, ctx, current.projectId, { tagIds: c.addTagIds, tags: c.addTags }) : { ...NO_TAGS, all: [] };
  const names = await loadNames(tx, { tags: current.tagIds });
  const removeIds = new Set(c.removeTagIds ?? []);
  const removeNames = new Set((c.removeTags ?? []).map((n) => n.toLowerCase()));
  const next = [...new Set([...current.tagIds, ...resolved.all])].filter((t) => !removeIds.has(t) && !removeNames.has(names.tag(t).name.toLowerCase()));
  return { task: await setTaskTags(tx, ctx.user, tid, { tagIds: next }), resolved };
}

// ---- Create ----

const subtaskSpec = z
  .object({
    title: taskCreateSchema.shape.title,
    description: createDescription,
    ownerId: userRef.optional().describe('The owner: a user id or "me" (default: you)'),
    status: taskCreateSchema.shape.status.describe("todo (default) or done: sub-tasks have no other status"),
  })
  .strict();

const taskSpecShape = {
  ...taskCreateSchema.shape,
  priority: taskCreateSchema.shape.priority.describe('"low", "medium" or "high" (default: none). Top-level tasks only'),
  description: createDescription,
  ownerId: userRef.optional().describe('The owner: a user id or "me" (default: you); giving it to someone else notifies them'),
  ...tagInputs,
  subtasks: z.array(subtaskSpec).max(50).optional().describe("Sub-tasks to create under it, in order (top-level tasks only). Prefer these to a - [ ] checklist in the description for separate steps or pieces of work"),
};

type TaskSpec = z.output<z.ZodObject<typeof taskSpecShape>>;

const NESTED_SUBTASKS = "A sub-task can't have sub-tasks of its own";

function checkSpec(spec: TaskSpec) {
  if (spec.parentId === undefined) return;
  if (hasTags(spec)) throw badRequest(SUBTASK_TAGS);
  if (spec.priority != null) throw badRequest(SUBTASK_PRIORITY);
  if (spec.subtasks?.length) throw badRequest(NESTED_SUBTASKS);
}

async function describeSpec(db: DB, spec: TaskSpec): Promise<string> {
  if (spec.parentId !== undefined) return `the sub-task “${spec.title}” of task ${spec.parentId}`;
  const tags = hasTags(spec) ? ` with the tags ${await describeTagInputs(db, spec)}` : "";
  const subs = spec.subtasks?.length ? ` and ${spec.subtasks.length} ${spec.subtasks.length === 1 ? "sub-task" : "sub-tasks"}` : "";
  const priority = spec.priority ? ` (${TASK_PRIORITY_LABEL[spec.priority]} priority)` : "";
  return `the task “${spec.title}”${priority}${tags}${subs}`;
}

/** Creates one task with its sub-tasks and tags, inside the call's transaction. */
async function createFromSpec(tx: Tx, ctx: ToolContext, projectId: number, spec: TaskSpec) {
  const { tagIds, tags, subtasks, ownerId, ...body } = spec;
  checkSpec(spec);
  const created = await createTask(tx, ctx.user, projectId, { ...body, ...(ownerId === undefined ? {} : { ownerId: resolveUser(ctx.user, ownerId) }) });
  let phases = created.phases;
  for (const s of subtasks ?? []) {
    const { ownerId: subOwner, ...sub } = s;
    const r = await createTask(tx, ctx.user, projectId, {
      ...sub,
      phaseId: body.phaseId,
      parentId: created.task.id,
      ...(subOwner === undefined ? {} : { ownerId: resolveUser(ctx.user, subOwner) }),
    });
    phases = r.phases;
  }
  let resolved = NO_TAGS;
  if (hasTags(spec)) {
    const r = await resolveTagInputs(tx, ctx, projectId, { tagIds, tags });
    resolved = r;
    await setTaskTags(tx, ctx.user, created.task.id, { tagIds: r.all });
  }
  const task = subtasks?.length || hasTags(spec) ? await taskDTO(tx, created.task.id) : created.task;
  return { task, batchId: created.batchId, phases, resolved };
}

const createTaskTool = defineTool({
  name: "create_task",
  description: describe(
    "Creates a task in a phase (or a sub-task with parentId), on a project, your Personal Board or the backlog, optionally with its priority, sub-tasks and tags in the same call; owner defaults to you. Several tasks at once: create_tasks."
  ),
  input: z.object({ projectId: id.describe("Project id (your Personal Board's and the backlog's ids work too)"), ...taskSpecShape, ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, { projectId, confirmation, ...spec }) => {
    let resolved = NO_TAGS;
    return shaped(
      await guarded({
        ctx,
        tool: "create_task",
        input: { projectId, confirmation, ...spec },
        change: sentence([`create ${await describeSpec(ctx.db, spec)}`]),
        tasks: async () => (spec.parentId === undefined ? [] : [spec.parentId]),
        run: async (tx) => {
          const r = await createFromSpec(tx, ctx, projectId, spec);
          resolved = r.resolved;
          return r;
        },
      }),
      async (r) => ({ ...(await taskResult(ctx, r)), ...(hasTags(spec) ? { tags: tagReport(resolved) } : {}) }),
    );
  },
});

const createTasksTool = defineTool({
  name: "create_tasks",
  description: describe(
    "Creates several tasks in one project at once (each in its own phase, with its own owner, tags and sub-tasks), all or none."
  ),
  input: z
    .object({
      projectId: id.describe("Project id (your Personal Board's and the backlog's ids work too)"),
      tasks: z.array(z.object(taskSpecShape).strict()).min(1).max(50).describe("The tasks to create, in order"),
      ...confirmationInput,
    })
    .strict(),
  readOnly: false,
  handler: async (ctx, { projectId, confirmation, tasks }) => {
    const resolved: ResolvedTagNames[] = [];
    const described = await Promise.all(tasks.slice(0, 10).map((t) => describeSpec(ctx.db, t)));
    const more = tasks.length > described.length ? `, and ${tasks.length - described.length} more` : "";
    return shaped(
      await guarded({
        ctx,
        tool: "create_tasks",
        input: { projectId, confirmation, tasks },
        change: sentence([`create ${described.join(", ")}${more}`]),
        tasks: async () => tasks.flatMap((t) => (t.parentId === undefined ? [] : [t.parentId])),
        run: async (tx) => {
          const results = [];
          for (const spec of tasks) {
            const r = await createFromSpec(tx, ctx, projectId, spec);
            resolved.push(r.resolved);
            results.push(r);
          }
          return results;
        },
      }),
      async (results) => ({
        tasks: await Promise.all(results.map((r) => shapeTask(ctx.db, r.task))),
        batchIds: results.map((r) => r.batchId),
        ...(tasks.some(hasTags) ? { tags: tagReport(mergeTagReports(resolved)) } : {}),
      }),
    );
  },
});

// ---- Update ----

interface Update {
  taskId: number;
  patch: Patch;
  tags: TagChange;
}

async function describeUpdate(db: DB, u: Omit<Update, "taskId">): Promise<string[]> {
  return [...(await patchParts(db, u.patch)), ...(await tagChangeParts(db, u.tags))];
}

/** Applies one task's field changes and tag changes, inside the call's transaction. */
async function applyUpdate(tx: Tx, ctx: ToolContext, u: Update) {
  const patching = Object.keys(u.patch).length > 0;
  const tagging = hasTagChange(u.tags);
  const updated = patching || !tagging ? await updateTask(tx, ctx.user, u.taskId, u.patch) : null;
  const tagged = tagging ? await applyTagChange(tx, ctx, u.taskId, u.tags) : null;
  return {
    task: tagged?.task ?? updated!.task,
    batchId: tagged?.task.batchId ?? updated!.batchId,
    phases: updated?.phases ?? [],
    resolved: tagged?.resolved ?? NO_TAGS,
  };
}

const updateTaskTool = defineTool({
  name: "update_task",
  description: describe(
    "Updates a task or sub-task: title, description, status, priority and reminder (top-level tasks; null clears either), owner, pin, phase or position, and adds or removes tags, in one call. Reminders on your own tasks need no approval. Several tasks at once: update_tasks."
  ),
  input: z.object({ taskId, ...updateShape, ...tagChangeInputs, ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, ...fields }) => {
    const { change: tags, rest } = splitTagChange(fields);
    const update: Update = { taskId: tid, patch: resolvePatch(ctx.user, rest), tags };
    let resolved = NO_TAGS;
    return shaped(
      await guarded({
        ctx,
        tool: "update_task",
        input: { taskId: tid, confirmation, ...fields },
        change: sentence(await describeUpdate(ctx.db, update)),
        tasks: async () => [tid],
        run: async (tx) => {
          const r = await applyUpdate(tx, ctx, update);
          resolved = r.resolved;
          return r;
        },
      }),
      async (r) => ({ ...(await taskResult(ctx, r)), ...(hasTagChange(tags) ? { tags: tagReport(resolved) } : {}) }),
    );
  },
});

const updateTasksTool = defineTool({
  name: "update_tasks",
  description: describe(
    "Changes several tasks in one call, all or none: the same change on every task in taskIds (changes), and/or each task its own change (updates, positions included). Fields are those of update_task, tags added or removed included."
  ),
  input: z
    .object({
      taskIds: z.array(id).min(1).max(100).optional().describe("Tasks that all get `changes`"),
      changes: z
        .object({ ...bulkShape, ...tagChangeInputs })
        .strict()
        .optional()
        .describe("The fields to set on every task in taskIds"),
      updates: z
        .array(z.object({ taskId, ...updateShape, ...tagChangeInputs }).strict())
        .min(1)
        .max(100)
        .optional()
        .describe("Per-task changes, applied in order after taskIds"),
      ...confirmationInput,
    })
    .strict()
    .refine((v) => (v.taskIds === undefined) === (v.changes === undefined), { message: "Give taskIds and changes together", path: ["changes"] })
    .refine((v) => v.taskIds !== undefined || v.updates !== undefined, { message: "Give taskIds with changes, or updates", path: ["updates"] }),
  readOnly: false,
  handler: async (ctx, input) => {
    const updates: Update[] = [];
    if (input.taskIds && input.changes) {
      const { change: tags, rest } = splitTagChange(input.changes);
      const patch = resolvePatch(ctx.user, rest);
      for (const tid of new Set(input.taskIds)) updates.push({ taskId: tid, patch, tags });
    }
    for (const u of input.updates ?? []) {
      const { taskId: tid, ...fields } = u;
      const { change: tags, rest } = splitTagChange(fields);
      updates.push({ taskId: tid, patch: resolvePatch(ctx.user, rest), tags });
    }
    const lines: string[] = [];
    if (input.taskIds && input.changes) {
      const n = new Set(input.taskIds).size;
      lines.push(`${sentence(await describeUpdate(ctx.db, updates[0]!))} (on ${n} ${n === 1 ? "task" : "tasks"})`);
    }
    const perTask = updates.slice(updates.length - (input.updates?.length ?? 0));
    for (const u of perTask.slice(0, 10)) lines.push(`Task ${u.taskId}: ${sentence(await describeUpdate(ctx.db, u))}`);
    if ((input.updates?.length ?? 0) > 10) lines.push(`…and ${input.updates!.length - 10} more per-task changes.`);
    const resolved: ResolvedTagNames[] = [];
    const tagging = updates.some((u) => hasTagChange(u.tags));
    return shaped(
      await guarded({
        ctx,
        tool: "update_tasks",
        input,
        change: lines.join(" "),
        tasks: async () => updates.map((u) => u.taskId),
        run: async (tx) => {
          const results = [];
          for (const u of updates) {
            const r = await applyUpdate(tx, ctx, u);
            resolved.push(r.resolved);
            results.push(r);
          }
          return results;
        },
      }),
      async (results) => {
        const names = await namesForTasks(ctx.db, results.map((r) => r.task));
        return {
          tasks: results.map((r) => ({
            id: r.task.id,
            title: r.task.title,
            status: r.task.status,
            priority: r.task.priority,
            owner: names.user(r.task.ownerId),
            phase: names.phase(r.task.phaseId),
            tags: r.task.tagIds.map((t) => names.tag(t)),
            reminderAt: r.task.reminderAt,
            orderIndex: r.task.orderIndex,
          })),
          batchIds: results.map((r) => r.batchId),
          ...(tagging ? { tags: tagReport(mergeTagReports(resolved)) } : {}),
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
  description: describe("Promotes a sub-task to a top-level task: right after its former parent, or in phaseId at orderIndex. A sub-task shared with linked tasks becomes a task of its own and is removed from every linked task's list."),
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
    "Replaces a top-level task's whole tag set (sub-tasks have no tags). Ids in tagIds, names in tags; both empty removes every tag. To add or remove a few, use update_task's addTags and removeTags instead. The result says which tags were reused and which were created.",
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
    "Links two top-level tasks on the same board so they share one sub-task list. Links form groups around one root task, which can be linked to any number of tasks; a task already linked to a root can't be linked to anything else (link the new task to the root instead), and two groups never merge. Linking two unlinked tasks makes taskId the root. When both sides have sub-tasks, mode picks merge (both lists, this task's first) or overwrite (the target side's are replaced on every task sharing them).",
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
      async (r) => ({ task: await shapeTask(ctx.db, r.task), partners: await Promise.all(r.partners.map((p) => shapeTask(ctx.db, p))), batchId: r.batchId }),
    ),
});

const blockerLabel = (input: { blockerId?: number | undefined; phaseId?: number | undefined }) =>
  input.phaseId !== undefined ? `phase ${input.phaseId}` : `task ${input.blockerId}`;

const setTaskBlockerTool = defineTool({
  name: "set_task_blocker",
  description: describe(
    "Makes a task wait on another task (blockerId) or on a phase (phaseId, from list_phases), across projects and boards: it shows as blocked until the blocker task is done, or until every task in the phase is done. Give exactly one of blockerId and phaseId. remove: true ends the wait. Links never loop, and a task can't wait on its own phase.",
  ),
  input: z
    .object({
      taskId: taskId.describe("The task that waits"),
      blockerId: id.optional().describe("The task it waits on"),
      phaseId: id.optional().describe("The phase it waits on"),
      remove: z.boolean().optional().describe("true removes the link instead"),
      ...confirmationInput,
    })
    .strict()
    .refine((v) => (v.blockerId === undefined) !== (v.phaseId === undefined), { message: "Give exactly one of blockerId and phaseId" }),
  readOnly: false,
  handler: async (ctx, input) =>
    shaped(
      await guarded({
        ctx,
        tool: "set_task_blocker",
        input,
        change: input.remove
          ? `Task ${input.taskId} no longer waits on ${blockerLabel(input)}.`
          : `Task ${input.taskId} waits on ${blockerLabel(input)}.`,
        tasks: async () => [input.taskId],
        run: (tx) => {
          if (input.phaseId !== undefined) {
            return input.remove ? removePhaseBlocker(tx, ctx.user, input.taskId, input.phaseId) : addBlocker(tx, ctx.user, input.taskId, { phaseId: input.phaseId });
          }
          return input.remove ? removeBlocker(tx, ctx.user, input.taskId, input.blockerId!) : addBlocker(tx, ctx.user, input.taskId, { blockerId: input.blockerId! });
        },
      }),
      async (task) => ({ task: await shapeTask(ctx.db, task) }),
    ),
});

const unlinkTasksTool = defineTool({
  name: "unlink_tasks",
  description: describe(
    "Takes a task out of its link group, keeping its own copy of the sub-task list. A linked task leaves alone; unlinking the group's root ends the link for every task in it, each keeping its own copy.",
  ),
  input: z.object({ taskId, ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, input) =>
    shaped(
      await guarded({
        ctx,
        tool: "unlink_tasks",
        input,
        change: `Unlink the sub-tasks of task ${input.taskId} from its linked tasks.`,
        tasks: async (tx) => {
          const [row] = await tx<{ linked_with_id: number | null }[]>`SELECT linked_with_id FROM tasks WHERE id = ${input.taskId}`;
          if (row?.linked_with_id != null) return [input.taskId, row.linked_with_id];
          const members = await tx<{ id: number }[]>`SELECT id FROM tasks WHERE linked_with_id = ${input.taskId} ORDER BY id`;
          return [input.taskId, ...members.map((m) => m.id)];
        },
        run: (tx) => unlinkSubtasks(tx, ctx.user, input.taskId),
      }),
      async (r) => ({ task: await shapeTask(ctx.db, r.task), partners: await Promise.all(r.partners.map((p) => shapeTask(ctx.db, p))), batchId: r.batchId }),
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
    "Sets a task-level subscriber override: a role for a user on this task, or (isExcluded) leaves out a subscriber the task inherits from its project; remove: true drops the user's override, so they are back to what the project gives them.",
  ),
  input: z
    .object({
      taskId,
      userId: userRef.describe('The user: an id or "me"'),
      isExcluded: z.boolean().default(false).describe("true excludes an inherited project subscriber from this task"),
      role: subscriberRole.optional().describe("Their role on the task (needed unless isExcluded or remove)"),
      remove: z.boolean().default(false).describe("true removes the user's task-level override"),
      ...confirmationInput,
    })
    .strict()
    .refine((v) => v.remove || v.isExcluded || v.role !== undefined, { message: "Give a role, isExcluded: true or remove: true", path: ["role"] }),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, userId: who, isExcluded, role, remove }) => {
    const userId = resolveUser(ctx.user, who);
    return shaped(
      await guarded({
        ctx,
        tool: "set_task_subscriber",
        input: { taskId: tid, confirmation, userId: who, isExcluded, role, remove },
        change: remove
          ? `Remove user ${userId}'s subscriber override from the task.`
          : isExcluded
            ? `Exclude user ${userId} from the task's subscribers.`
            : `Subscribe user ${userId} to the task as ${role}.`,
        tasks: async () => [tid],
        run: (tx) =>
          remove
            ? removeTaskSubscriber(tx, ctx.user, tid, userId)
            : setTaskSubscriber(tx, ctx.user, tid, isExcluded ? { userId, isExcluded: true } : { userId, isExcluded: false, role: role! }),
      }),
      (r) => subscribersResult(ctx, r),
    );
  },
});

const moveToTeamBoardTool = defineTool({
  name: "move_to_team_board",
  description: describe(
    "Moves a task (with its sub-tasks; a sub-task alone becomes a top-level task) onto its workspace's Team Board, to the end of one of the board's own columns, phaseId (default: the first; a project's column takes move_on_team_board or move_to_roadmap). It keeps its owner when that person is in the workspace, else you become its owner; tags of the Personal Board become the workspace's tags of the same name. A task from another workspace goes through Personal Board first. Undoable in the app.",
  ),
  input: z
    .object({
      taskId,
      phaseId: id.optional().describe("The Team Board column it lands in (get_team_board); the first by default"),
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
        change: `Move task ${tid} with its sub-tasks to the Team Board.`,
        tasks: async () => [tid],
        run: async (tx) => moveToTeamBoard(tx, ctx.user, tid, await requireWorkspace(tx, ctx.user, workspaceId), phaseId === undefined ? {} : { phaseId }),
      }),
      async (r) => ({ task: await shapeTask(ctx.db, await taskDTO(ctx.db, tid)), batchId: r.batchId }),
    ),
});

const moveOnTeamBoardTool = defineTool({
  name: "move_on_team_board",
  description: describe(
    "Moves a top-level task (with its sub-tasks) between columns of its workspace's Team Board (get_team_board), which may belong to different projects: the board's own columns and every project's unscheduled phases. You need edit rights on both projects. It keeps its owner, tags and subscribers; a link sharing its sub-tasks with another task ends when it changes project. Started or finished work can't go into a blocked phase. Undoable in the app.",
  ),
  input: z
    .object({
      taskId,
      phaseId: id.describe("The Team Board column it lands in (get_team_board)"),
      orderIndex: z.number().int().min(0).optional().describe("Its position among the column's tasks; the end by default"),
      ...confirmationInput,
    })
    .strict(),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, phaseId, orderIndex }) =>
    shaped(
      await guarded({
        ctx,
        tool: "move_on_team_board",
        input: { taskId: tid, confirmation, phaseId, orderIndex },
        change: `Move task ${tid} with its sub-tasks to Team Board column ${phaseId}.`,
        tasks: async () => [tid],
        run: (tx) => moveTaskOnTeamBoard(tx, ctx.user, tid, orderIndex === undefined ? { phaseId } : { phaseId, orderIndex }),
      }),
      async (r) => ({ task: await shapeTask(ctx.db, await taskDTO(ctx.db, tid)), batchId: r.batchId }),
    ),
});

const moveToBacklogTool = defineTool({
  name: "move_to_backlog",
  description: describe(
    "Moves a task (with its sub-tasks; a sub-task alone becomes a top-level task) into its workspace's backlog (a Personal Board task into workspaceId). It keeps its owner unless they aren't in that workspace; its reminder is removed, as backlog tasks have none. Undoable in the app.",
  ),
  input: z
    .object({
      taskId,
      workspaceId: id.optional().describe("For a Personal Board task: the workspace whose backlog it joins (list_workspaces); your current one when omitted"),
      ...confirmationInput,
    })
    .strict(),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, workspaceId }) =>
    shaped(
      await guarded({
        ctx,
        tool: "move_to_backlog",
        input: { taskId: tid, confirmation, workspaceId },
        change: `Move task ${tid} to the backlog.`,
        tasks: async () => [tid],
        run: async (tx) => moveToBacklog(tx, ctx.user, tid, await requireWorkspace(tx, ctx.user, workspaceId), {}),
      }),
      async (r) => ({ task: await shapeTask(ctx.db, await taskDTO(ctx.db, tid)), batchId: r.batchId }),
    ),
});

const moveToMyBoardTool = defineTool({
  name: "move_to_my_board",
  description: describe(
    "Moves a task (with its sub-tasks; a sub-task alone becomes a top-level task) onto your Personal Board, to the end of column phaseId (default: the first). You become the owner of it and its sub-tasks, and its tags become your personal tags of the same name. Undoable in the app.",
  ),
  input: z
    .object({
      taskId,
      phaseId: id.optional().describe("The Personal Board column it lands in (get_my_board); the first by default"),
      ...confirmationInput,
    })
    .strict(),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, phaseId }) =>
    shaped(
      await guarded({
        ctx,
        tool: "move_to_my_board",
        input: { taskId: tid, confirmation, phaseId },
        change: `Move task ${tid} to your Personal Board, taking it over.`,
        tasks: async () => [tid],
        run: (tx) => moveToBoard(tx, ctx.user, tid, phaseId === undefined ? {} : { phaseId }),
      }),
      async (r) => ({ task: await shapeTask(ctx.db, await taskDTO(ctx.db, tid)), batchId: r.batchId }),
    ),
});

const moveToRoadmapTool = defineTool({
  name: "move_to_roadmap",
  description: describe(
    "Moves a task from the Personal Board, the backlog or the Team Board (with its sub-tasks; a sub-task alone becomes a top-level task) into a phase of a roadmap project you can edit. An unowned task becomes yours. A backlog or Team Board task stays in its workspace; a Personal Board task can go to any of yours. To move a task between phases of the same project, use update_task's phaseId. Undoable in the app.",
  ),
  input: z
    .object({
      taskId,
      projectId: id.describe("The roadmap project (list_projects)"),
      phaseId: id.describe("The phase in that project it lands in (list_phases)"),
      ...confirmationInput,
    })
    .strict(),
  readOnly: false,
  handler: async (ctx, { taskId: tid, confirmation, projectId, phaseId }) =>
    shaped(
      await guarded({
        ctx,
        tool: "move_to_roadmap",
        input: { taskId: tid, confirmation, projectId, phaseId },
        change: `Move task ${tid} into phase ${phaseId} of project ${projectId}.`,
        tasks: async () => [tid],
        run: (tx) => moveToRoadmap(tx, ctx.user, tid, { projectId, phaseId }),
      }),
      async (r) => ({ task: await shapeTask(ctx.db, await taskDTO(ctx.db, tid)), batchId: r.batchId }),
    ),
});

const archiveTaskTool = defineTool({
  name: "archive_task",
  description: describe(
    "Archives a top-level task with its sub-tasks, or one sub-task on its own (editors); nothing is deleted and a linked task is unlinked first. restore: true brings an archived task back to the end of its phase (a sub-task to the end of its parent's list).",
  ),
  input: z.object({ taskId, restore: z.boolean().default(false).describe("true restores the archived task instead"), ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, input) =>
    shaped(
      await guarded({
        ctx,
        tool: "archive_task",
        input,
        change: input.restore ? `Restore task ${input.taskId} from the archive.` : `Archive task ${input.taskId} with its sub-tasks.`,
        tasks: async () => [input.taskId],
        run: (tx) => (input.restore ? restoreTask(tx, ctx.user, input.taskId) : archiveTask(tx, ctx.user, input.taskId)),
      }),
      async (r) => ({
        task: await shapeTask(ctx.db, await taskDTO(ctx.db, input.taskId)),
        ...(input.restore ? { restored: true } : { archived: true }),
        batchId: r.batchId,
      }),
    ),
});

export const taskWriteTools: readonly Tool[] = [
  createTaskTool,
  createTasksTool,
  updateTaskTool,
  updateTasksTool,
  nestTaskTool,
  promoteTaskTool,
  setTaskTagsTool,
  linkTasksTool,
  unlinkTasksTool,
  setTaskBlockerTool,
  setTaskSubscriberTool,
  moveToTeamBoardTool,
  moveOnTeamBoardTool,
  moveToBacklogTool,
  moveToMyBoardTool,
  moveToRoadmapTool,
  archiveTaskTool,
];
