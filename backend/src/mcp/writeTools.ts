import { z } from "zod";
import {
  dependencyType,
  phaseCreateSchema,
  phaseMoveSchema,
  phaseUpdateSchema,
  projectCreateSchema,
  projectUpdateSchema,
  subscriberRole,
  type ProjectChangeDTO,
  type ProjectDTO,
} from "@powerscape/shared";
import { dryRun, single, type DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { restoreProject } from "../services/archiveService.js";
import type { AuditRow } from "../services/auditService.js";
import type { UserRow } from "../services/authService.js";
import { addDependency, moveProject, previewProjectMove, removeDependency } from "../services/moveService.js";
import { markAllNotificationsRead, markNotification } from "../services/notificationService.js";
import { addPhaseDependency, movePhase, previewPhaseShift, removePhaseDependency } from "../services/phaseDependencyService.js";
import { createPhase, getPhaseRow, reorderPhases, updatePhase } from "../services/phaseService.js";
import { createProject, getProjectDetail, updateProject } from "../services/projectService.js";
import { requireWorkspace } from "../services/workspaceService.js";
import { setProjectTags } from "../services/projectTagService.js";
import { removeProjectSubscriber, setProjectSubscriber } from "../services/subscriberService.js";
import { requireDatePermission } from "./dateRules.js";
import { guarded } from "./guard.js";
import { shapeProject } from "./readTools.js";
import { defineTool, type Tool } from "./registry.js";
import { loadNames } from "./shape.js";
import { datePermission, describe, id, projectRefs, resolveUser, shaped, shapePhaseBrief, shiftedTasks, userRef } from "./writeShared.js";

/**
 * The write tools for projects, phases and notifications; task tools are in
 * `taskWriteTools.ts`. Each runs the same service as the app's REST route, inside `guarded`, which
 * adds the MCP-only rules: project and phase dates only for owners and admins, and approval for
 * other users' tasks. Moves that can auto-shift other projects or phases come as `preview_*` and
 * `apply_*`; the apply is refused while the preview's conflicts remain, as in the app.
 */

const projectId = id.describe("Project id (from list_projects or search)");
const phaseId = id.describe("Phase id (from list_phases)");

async function projectResult(db: DB, user: UserRow, project: ProjectDTO) {
  const names = await loadNames(db, { users: [project.ownerId], projectTags: project.tagIds });
  return { project: shapeProject(project, names) };
}

/** Project date changes with project names (or "A project you can't see"). */
async function shapeChanges(db: DB, user: UserRow, changes: readonly ProjectChangeDTO[]) {
  const refs = await projectRefs(db, user, changes.map((c) => c.projectId));
  return changes.map((c) => ({ project: refs.get(c.projectId)!, oldStart: c.oldStart, oldEnd: c.oldEnd, newStart: c.newStart, newEnd: c.newEnd }));
}

// ---- Projects ----

const createProjectTool = defineTool({
  name: "create_project",
  description: describe(
    "Creates a roadmap project in your current workspace, or the one workspaceId names (you become a project admin; give ownerId to make someone else its owner).",
  ),
  input: z
    .object({
      ...projectCreateSchema.shape,
      ownerId: id.optional().describe("The owner (default: you); must be a member of the workspace"),
      workspaceId: id.optional().describe("The workspace (list_workspaces); your current one when omitted"),
    })
    .strict(),
  readOnly: false,
  handler: async (ctx, { workspaceId, ...input }) =>
    shaped(
      await guarded({
        ctx,
        tool: "create_project",
        input: { ...input, ...(workspaceId === undefined ? {} : { workspaceId }) },
        change: `Create the project “${input.name}”.`,
        run: async (tx) => createProject(tx, ctx.user, input, workspaceId === undefined ? undefined : await requireWorkspace(tx, ctx.user, workspaceId)),
      }),
      (p) => projectResult(ctx.db, ctx.user, p),
    ),
});

const updateProjectTool = defineTool({
  name: "update_project",
  description: describe(
    "Updates a project's name, description, status, owner (project admins), pin or actual end date. Start and end dates change through preview_project_move and apply_project_move.",
    { dates: true },
  ),
  input: z.object({ projectId, ...projectUpdateSchema.shape, ownerId: userRef.optional().describe('The owner: a user id or "me"') }).strict(),
  readOnly: false,
  handler: async (ctx, { projectId: pid, ownerId, ...rest }) => {
    const patch = { ...rest, ...(ownerId === undefined ? {} : { ownerId: resolveUser(ctx.user, ownerId) }) };
    return shaped(
      await guarded({
        ctx,
        tool: "update_project",
        input: { projectId: pid, ownerId, ...rest },
        change: `Update project ${pid}.`,
        run: async (tx) => {
          // The actual end date is a project end date too.
          if (patch.actualEndDate !== undefined) await requireDatePermission(tx, ctx.user, [pid]);
          return updateProject(tx, ctx.user, pid, patch);
        },
      }),
      (p) => projectResult(ctx.db, ctx.user, p),
    );
  },
});

const setProjectTagsTool = defineTool({
  name: "set_project_tags",
  description: describe(
    "Replaces a project's tags with the given project tag ids (project editors; an empty list removes them all); list_project_tags gives the ids. The first tag becomes the primary tag, which sets the project's colour; primaryTagId picks another of the given tags.",
  ),
  input: z
    .object({
      projectId,
      tagIds: z.array(id).max(20).describe("The project's whole tag set"),
      primaryTagId: id.nullable().optional().describe("One of tagIds; omitted keeps the current primary tag"),
    })
    .strict(),
  readOnly: false,
  handler: async (ctx, { projectId: pid, ...body }) =>
    shaped(
      await guarded({
        ctx,
        tool: "set_project_tags",
        input: { projectId: pid, ...body },
        change: body.tagIds.length === 0 ? `Remove every tag from project ${pid}.` : `Set the tags of project ${pid}.`,
        run: async (tx) => {
          await setProjectTags(tx, ctx.user, pid, body);
          return (await getProjectDetail(tx, ctx.user, pid)).project;
        },
      }),
      (p) => projectResult(ctx.db, ctx.user, p),
    ),
});

const archiveProjectTool = defineTool({
  name: "archive_project",
  description: describe("Archives a project (project admins); nothing is deleted. restore: true brings an archived project back to Active."),
  input: z.object({ projectId, restore: z.boolean().default(false).describe("true restores the archived project instead") }).strict(),
  readOnly: false,
  handler: async (ctx, input) =>
    shaped(
      await guarded({
        ctx,
        tool: "archive_project",
        input,
        change: input.restore ? `Restore project ${input.projectId}.` : `Archive project ${input.projectId}.`,
        run: async (tx) => {
          if (!input.restore) return updateProject(tx, ctx.user, input.projectId, { status: "archived" });
          await restoreProject(tx, ctx.user, input.projectId);
          return (await getProjectDetail(tx, ctx.user, input.projectId)).project;
        },
      }),
      (p) => projectResult(ctx.db, ctx.user, p),
    ),
});

const projectMoveInput = z
  .object({
    projectId,
    startDate: projectCreateSchema.shape.startDate.describe("New start date, YYYY-MM-DD"),
    predictedEndDate: projectCreateSchema.shape.predictedEndDate.describe("New end date, YYYY-MM-DD"),
  })
  .strict();

/** The tasks whose reminders a project move would carry, found by running the move and rolling it back. */
async function projectMoveShiftedTaskIds(db: DB, user: UserRow, pid: number, dates: { startDate: string; predictedEndDate: string }): Promise<number[]> {
  return dryRun(db, async (tx) => {
    const { mark } = await single(tx<{ mark: number }[]>`SELECT COALESCE(MAX(id), 0) AS mark FROM audit_log`);
    await moveProject(tx, user, pid, dates, { preview: true });
    const rows = await tx<Pick<AuditRow, "entity_id" | "old_values" | "new_values">[]>`
      SELECT entity_id, old_values, new_values FROM audit_log WHERE id > ${mark} AND entity_type = 'task' ORDER BY id`;
    return rows.filter((r) => r.old_values?.reminder_at !== r.new_values?.reminder_at).map((r) => r.entity_id);
  });
}

const previewProjectMoveTool = defineTool({
  name: "preview_project_move",
  description: describe(
    "Previews moving or resizing a project: the projects auto-shift would move, conflicts (pinned or completed projects in the way), and the tasks whose reminders shift, with other users' grouped by owner. Changes nothing.",
    { dates: true },
  ),
  input: projectMoveInput,
  readOnly: true,
  handler: async ({ db, user }, { projectId: pid, ...dates }) => {
    const preview = await previewProjectMove(db, user, pid, dates);
    const taskIds = preview.conflicts.length === 0 ? await projectMoveShiftedTaskIds(db, user, pid, dates) : [];
    const conflictRefs = await projectRefs(db, user, preview.conflicts.map((c) => c.projectId));
    return {
      changes: await shapeChanges(db, user, preview.changes),
      conflicts: preview.conflicts.map((c) => ({ project: conflictRefs.get(c.projectId)!, requiredStart: c.requiredStart })),
      shiftedPhases: preview.shiftedPhases,
      shiftedTasks: await shiftedTasks(db, user, taskIds),
      ...(preview.conflicts.length > 0 ? { canApply: false, whyNot: "Resolve the conflicts first: unpin those projects or pick other dates." } : await datePermission(db, user, pid)),
    };
  },
});

const applyProjectMoveTool = defineTool({
  name: "apply_project_move",
  description: describe(
    "Moves or resizes a project, auto-shifting the projects that depend on it and carrying their phases and reminders, in one undoable batch. Refused while preview_project_move shows conflicts.",
    { dates: true },
  ),
  input: projectMoveInput,
  readOnly: false,
  handler: async (ctx, { projectId: pid, ...dates }) =>
    shaped(
      await guarded({
        ctx,
        tool: "apply_project_move",
        input: { projectId: pid, ...dates },
        change: `Move project ${pid} to ${dates.startDate} – ${dates.predictedEndDate}.`,
        dateProjects: async () => [pid],
        run: (tx) => moveProject(tx, ctx.user, pid, dates),
      }),
      async (r) => ({ changes: await shapeChanges(ctx.db, ctx.user, r.changes), shiftedPhases: r.shiftedPhases, shiftedTasks: r.shiftedTasks, batchId: r.batchId }),
    ),
});

const addProjectDependencyTool = defineTool({
  name: "add_project_dependency",
  description: describe(
    "Makes a project wait on another (finish-to-start by default, with lag in working days); projects that now violate the link are auto-shifted.",
    { dates: true },
  ),
  input: z
    .object({
      projectId: projectId.describe("The project that waits (the successor)"),
      predecessorId: id.describe("The project it waits on"),
      type: dependencyType.default("FS").describe("FS: starts after it finishes; SS: starts with it; FF: finishes with it"),
      lagDays: z.number().int().min(-365).max(365).default(0).describe("Working days of lag"),
    })
    .strict(),
  readOnly: false,
  handler: async (ctx, { projectId: pid, ...link }) =>
    shaped(
      await guarded({
        ctx,
        tool: "add_project_dependency",
        input: { projectId: pid, ...link },
        change: `Make project ${pid} wait on project ${link.predecessorId}.`,
        dateProjects: async () => [pid],
        run: (tx) => addDependency(tx, ctx.user, pid, link),
      }),
      async (r) => ({ dependency: r.dependency, changes: await shapeChanges(ctx.db, ctx.user, r.changes), batchId: r.batchId }),
    ),
});

const removeProjectDependencyTool = defineTool({
  name: "remove_project_dependency",
  description: describe("Removes a link between two projects (dates stay where they are)."),
  input: z.object({ projectId, dependencyId: id.describe("The link's id (get_project lists them)") }).strict(),
  readOnly: false,
  handler: async (ctx, input) =>
    shaped(
      await guarded({
        ctx,
        tool: "remove_project_dependency",
        input,
        change: `Remove link ${input.dependencyId}.`,
        run: (tx) => removeDependency(tx, ctx.user, input.projectId, input.dependencyId),
      }),
      (batchId) => ({ removed: true, batchId }),
    ),
});

const setProjectSubscriberTool = defineTool({
  name: "set_project_subscriber",
  description: describe(
    "Adds a subscriber to a project or changes their role (project admins); remove: true unsubscribes them (their per-task overrides are kept).",
  ),
  input: z
    .object({
      projectId,
      userId: userRef.describe('The user: an id or "me"'),
      role: subscriberRole.optional().describe("Their role (needed unless remove)"),
      remove: z.boolean().default(false).describe("true unsubscribes the user"),
    })
    .strict()
    .refine((v) => v.remove || v.role !== undefined, { message: "Give a role, or remove: true", path: ["role"] }),
  readOnly: false,
  handler: async (ctx, { projectId: pid, userId: who, role, remove }) => {
    const userId = resolveUser(ctx.user, who);
    if (remove) {
      return shaped(
        await guarded({
          ctx,
          tool: "set_project_subscriber",
          input: { projectId: pid, userId: who, remove },
          change: `Unsubscribe user ${userId} from project ${pid}.`,
          run: (tx) => removeProjectSubscriber(tx, ctx.user, pid, userId),
        }),
        (r) => ({ removed: true, batchId: r.batchId }),
      );
    }
    return shaped(
      await guarded({
        ctx,
        tool: "set_project_subscriber",
        input: { projectId: pid, userId: who, role },
        change: `Subscribe user ${userId} to project ${pid} as ${role}.`,
        run: (tx) => setProjectSubscriber(tx, ctx.user, pid, { userId, role: role! }),
      }),
      (r) => ({ subscriber: { id: r.subscriber.id, user: { id: r.subscriber.userId, name: r.subscriber.displayName }, role: r.subscriber.role }, batchId: r.batchId }),
    );
  },
});

// ---- Phases ----

const createPhaseTool = defineTool({
  name: "create_phase",
  description: describe(
    "Adds a phase at the end of a project, unscheduled (no dates; schedule it afterwards with preview_phase_move and apply_phase_move, giving both dates), or a column on your My board. Only the project's owner, a project admin or a system admin can add a phase to a roadmap project.",
    { dates: true },
  ),
  input: z.object({ projectId, ...phaseCreateSchema.shape }).strict(),
  readOnly: false,
  handler: async (ctx, { projectId: pid, ...body }) =>
    shaped(
      await guarded({
        ctx,
        tool: "create_phase",
        input: { projectId: pid, ...body },
        change: `Add the phase “${body.name}” to project ${pid}.`,
        dateProjects: async () => [pid],
        run: (tx) => createPhase(tx, ctx.user, pid, body),
      }),
      (r) => ({ phase: shapePhaseBrief(r), batchId: r.batchId }),
    ),
});

const updatePhaseTool = defineTool({
  name: "update_phase",
  description: describe("Renames a phase or changes its description; dates change through preview_phase_move and apply_phase_move."),
  input: z.object({ phaseId, ...phaseUpdateSchema.shape }).strict(),
  readOnly: false,
  handler: async (ctx, { phaseId: phid, ...body }) =>
    shaped(
      await guarded({
        ctx,
        tool: "update_phase",
        input: { phaseId: phid, ...body },
        change: `Update phase ${phid}.`,
        run: (tx) => updatePhase(tx, ctx.user, phid, body),
      }),
      (r) => ({ phase: shapePhaseBrief(r), batchId: r.batchId }),
    ),
});

const reorderPhasesTool = defineTool({
  name: "reorder_phases",
  description: describe("Sets the order of a project's phases (or your My board's columns); list every phase exactly once."),
  input: z.object({ projectId, phaseIds: z.array(id).min(1).describe("Every phase id of the project, in the new order") }).strict(),
  readOnly: false,
  handler: async (ctx, { projectId: pid, phaseIds }) =>
    shaped(
      await guarded({
        ctx,
        tool: "reorder_phases",
        input: { projectId: pid, phaseIds },
        change: `Reorder the phases of project ${pid}.`,
        run: (tx) => reorderPhases(tx, ctx.user, pid, { phaseIds }),
      }),
      (r) => ({ phases: r.phases.map((p) => ({ id: p.id, name: p.name, orderIndex: p.orderIndex })), batchId: r.batchId }),
    ),
});

const phaseMoveInput = z
  .object({
    phaseId,
    startDate: phaseMoveSchema.shape.startDate.describe("New start date, YYYY-MM-DD (kept when omitted)"),
    endDate: phaseMoveSchema.shape.endDate.describe("New end date, YYYY-MM-DD (kept when omitted)"),
  })
  .strict()
  .refine((v) => v.startDate !== undefined || v.endDate !== undefined, "Give a start date or an end date");

function shapePhaseMove(r: Awaited<ReturnType<typeof movePhase>>) {
  return { phaseChanges: r.phaseChanges, reminderChanges: r.reminderChanges, exceedsProjectEnd: r.exceedsProjectEnd };
}

const previewPhaseMoveTool = defineTool({
  name: "preview_phase_move",
  description: describe(
    "Previews moving or resizing a phase: the phases pushed later through their dependencies, the reminders moved with them (other users' tasks grouped by owner), and whether it passes the project's end. Changes nothing. A start before the phase's predecessors end is refused with the earliest start.",
    { dates: true },
  ),
  input: phaseMoveInput,
  readOnly: true,
  handler: async ({ db, user }, { phaseId: phid, ...dates }) => {
    const preview = await previewPhaseShift(db, user, phid, dates);
    const phase = await getPhaseRow(db, phid);
    return {
      ...shapePhaseMove(preview),
      shiftedTasks: await shiftedTasks(db, user, preview.reminderChanges.map((c) => c.taskId)),
      ...(await datePermission(db, user, phase.project_id)),
    };
  },
});

const applyPhaseMoveTool = defineTool({
  name: "apply_phase_move",
  description: describe(
    "Moves or resizes a phase: dependent phases are pushed later and reminders move with them, in one undoable batch. Refused when it would start before its predecessors end.",
    { dates: true },
  ),
  input: phaseMoveInput,
  readOnly: false,
  handler: async (ctx, { phaseId: phid, ...dates }) =>
    shaped(
      await guarded({
        ctx,
        tool: "apply_phase_move",
        input: { phaseId: phid, ...dates },
        change: `Move phase ${phid}.`,
        dateProjects: async (tx) => [(await getPhaseRow(tx, phid)).project_id],
        run: (tx) => movePhase(tx, ctx.user, phid, dates),
      }),
      (r) => ({ ...shapePhaseMove(r), batchId: r.batchId }),
    ),
});

const addPhaseDependencyTool = defineTool({
  name: "add_phase_dependency",
  description: describe(
    "Makes a phase wait on another phase of the same project (finish to start); phases that now violate it are pushed later.",
    { dates: true },
  ),
  input: z.object({ phaseId: phaseId.describe("The phase that waits"), predecessorId: id.describe("The phase it waits on") }).strict(),
  readOnly: false,
  handler: async (ctx, input) =>
    shaped(
      await guarded({
        ctx,
        tool: "add_phase_dependency",
        input,
        change: `Make phase ${input.phaseId} wait on phase ${input.predecessorId}.`,
        dateProjects: async (tx) => [(await getPhaseRow(tx, input.phaseId)).project_id],
        run: (tx) => addPhaseDependency(tx, ctx.user, input.phaseId, { predecessorId: input.predecessorId }),
      }),
      (r) => ({ dependency: r.dependency, phaseChanges: r.phaseChanges, reminderChanges: r.reminderChanges, phases: r.phases.map(shapePhaseBrief), batchId: r.batchId }),
    ),
});

const removePhaseDependencyTool = defineTool({
  name: "remove_phase_dependency",
  description: describe("Removes a dependency between two phases (dates stay; a phase it held may become unblocked)."),
  input: z.object({ phaseId, dependencyId: id.describe("The dependency's id (list_phases lists them)") }).strict(),
  readOnly: false,
  handler: async (ctx, input) =>
    shaped(
      await guarded({
        ctx,
        tool: "remove_phase_dependency",
        input,
        change: `Remove phase dependency ${input.dependencyId}.`,
        run: (tx) => removePhaseDependency(tx, ctx.user, input.phaseId, input.dependencyId),
      }),
      (r) => ({ removed: true, phases: r.phases.map(shapePhaseBrief), batchId: r.batchId }),
    ),
});

// ---- Notifications ----

const markNotificationsRead = defineTool({
  name: "mark_notifications_read",
  description: describe("Marks your notifications read (or unread): the ones listed, or all of them."),
  input: z
    .object({
      notificationIds: z.array(id).min(1).max(200).optional().describe("Notifications to mark (from list_notifications)"),
      all: z.boolean().optional().describe("true marks every notification read"),
      read: z.boolean().default(true).describe("false marks the listed ones unread"),
    })
    .strict(),
  readOnly: false,
  handler: async ({ db, user }, input) => {
    if (input.all === true) {
      if (input.notificationIds !== undefined || !input.read) throw badRequest("Give either notificationIds or all: true (which marks read)");
      return markAllNotificationsRead(db, user);
    }
    if (!input.notificationIds) throw badRequest("Give notificationIds or all: true");
    const updated = [];
    for (const nid of input.notificationIds) updated.push(await markNotification(db, user, nid, input.read));
    return { updated: updated.length, notifications: updated.map((n) => ({ id: n.id, readAt: n.readAt })) };
  },
});

export const writeTools: readonly Tool[] = [
  createProjectTool,
  updateProjectTool,
  setProjectTagsTool,
  archiveProjectTool,
  previewProjectMoveTool,
  applyProjectMoveTool,
  addProjectDependencyTool,
  removeProjectDependencyTool,
  setProjectSubscriberTool,
  createPhaseTool,
  updatePhaseTool,
  reorderPhasesTool,
  previewPhaseMoveTool,
  applyPhaseMoveTool,
  addPhaseDependencyTool,
  removePhaseDependencyTool,
  markNotificationsRead,
];
