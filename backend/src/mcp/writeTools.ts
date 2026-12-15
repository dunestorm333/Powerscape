import { z } from "zod";
import {
  colorTag,
  dependencyType,
  phaseCreateSchema,
  phaseMoveSchema,
  phaseUpdateSchema,
  projectCreateSchema,
  projectUpdateSchema,
  subscriberRole,
  tagName,
  type ProjectChangeDTO,
  type ProjectDTO,
} from "@powerscape/shared";
import { dryRun, single, type DB, type Tx } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { archivePhase, restorePhase, restoreProject } from "../services/archiveService.js";
import type { AuditRow } from "../services/auditService.js";
import { rejectPersonalProject, requireProjectRole } from "../services/accessService.js";
import type { UserRow } from "../services/authService.js";
import { addDependency, moveProject, previewProjectMove, removeDependency } from "../services/moveService.js";
import { markAllNotificationsRead, markNotification } from "../services/notificationService.js";
import { addPhaseDependency, movePhase, previewPhaseShift, removePhaseDependency } from "../services/phaseDependencyService.js";
import { createPhase, getPhaseRow, reorderPhases, updatePhase } from "../services/phaseService.js";
import { createProject, getProjectDetail, updateProject } from "../services/projectService.js";
import { linkBoardPhase, unlinkBoardPhase } from "../services/teamBoardService.js";
import { requireWorkspace } from "../services/workspaceService.js";
import { resolveProjectTagNames, setProjectTags, type ResolvedProjectTagNames } from "../services/projectTagService.js";
import { removeProjectSubscriber, setProjectSubscriber } from "../services/subscriberService.js";
import { requireDatePermission } from "./dateRules.js";
import { guarded } from "./guard.js";
import { shapeProject } from "./readTools.js";
import { defineTool, type Tool, type ToolContext } from "./registry.js";
import { loadNames } from "./shape.js";
import { confirmationInput, datePermission, describe, id, projectRefs, resolveUser, shaped, shapePhaseBrief, shiftedTasks, userRef } from "./writeShared.js";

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

// ---- Project tags ----

const projectTagByName = z
  .object({ name: tagName, color: colorTag.optional().describe("Hex colour like #6366f1, only used if the tag is created") })
  .strict();

const PROJECT_TAG_NAMES =
  "A name matching one of the workspace's project tags (regardless of case) reuses it; any other name creates that project tag, so prefer existing names (list_project_tags).";

/** A project's whole tag set: existing project tags by id, and by name. */
const projectTagInputs = {
  tagIds: z.array(id).max(20).optional().describe("Existing project tag ids (list_project_tags)"),
  tags: z.array(projectTagByName).max(20).optional().describe(`Project tags by name. ${PROJECT_TAG_NAMES}`),
};

/** Project tags added to or removed from a project's current ones. */
const projectTagChangeInputs = {
  addTagIds: z.array(id).max(20).optional().describe("Project tag ids to add"),
  addTags: z.array(projectTagByName).max(20).optional().describe(`Project tags to add by name. ${PROJECT_TAG_NAMES}`),
  removeTagIds: z.array(id).max(20).optional().describe("Project tag ids to remove"),
  removeTags: z.array(tagName).max(20).optional().describe("Project tag names to remove (regardless of case); ones the project doesn't carry are ignored"),
};

interface ProjectTagInputs {
  tagIds?: number[] | undefined;
  tags?: { name: string; color?: string | undefined }[] | undefined;
}

interface ProjectTagChange {
  addTagIds?: number[] | undefined;
  addTags?: { name: string; color?: string | undefined }[] | undefined;
  removeTagIds?: number[] | undefined;
  removeTags?: string[] | undefined;
}

const NO_PROJECT_TAGS: ResolvedProjectTagNames = { tagIds: [], reused: [], created: [] };

const hasProjectTags = (t: ProjectTagInputs) => (t.tagIds?.length ?? 0) + (t.tags?.length ?? 0) > 0;
const hasProjectTagChange = (c: ProjectTagChange) =>
  (c.addTagIds?.length ?? 0) + (c.addTags?.length ?? 0) + (c.removeTagIds?.length ?? 0) + (c.removeTags?.length ?? 0) > 0;

/**
 * The ids a call's project tags come to, creating named tags that don't exist yet. The project's
 * tags are checked first, so someone who can't tag the project gets the app's refusal rather than
 * new tags.
 */
async function resolveProjectTagInputs(tx: Tx, ctx: ToolContext, pid: number, input: ProjectTagInputs): Promise<ResolvedProjectTagNames & { all: number[] }> {
  let named = NO_PROJECT_TAGS;
  if (input.tags?.length) {
    await requireProjectRole(tx, ctx.user, pid, "admin");
    await rejectPersonalProject(tx, pid);
    const [project] = await tx<{ workspace_id: number }[]>`SELECT workspace_id FROM projects WHERE id = ${pid}`;
    named = await resolveProjectTagNames(tx, ctx.user, project!.workspace_id, input.tags);
  }
  return { ...named, all: [...new Set([...(input.tagIds ?? []), ...named.tagIds])] };
}

/** Which named project tags were reused and which created, for a result. */
const projectTagReport = (r: ResolvedProjectTagNames) => ({
  reused: r.reused.map((t) => ({ id: t.id, name: t.name })),
  created: r.created.map((t) => ({ id: t.id, name: t.name, color: t.color })),
});

async function projectTagNames(db: DB, tagIds: readonly number[]): Promise<string> {
  const names = await loadNames(db, { projectTags: tagIds });
  return tagIds.map((t) => names.projectTag(t).name || `#${t}`).join(", ");
}

async function describeProjectTags(db: DB, input: ProjectTagInputs): Promise<string> {
  return [...(input.tagIds?.length ? [await projectTagNames(db, input.tagIds)] : []), ...(input.tags ?? []).map((t) => t.name)].join(", ");
}

/** The id of the project tag among `tagIds` named `name` (regardless of case); 400 when there is none. */
async function primaryByName(db: DB, tagIds: readonly number[], name: string): Promise<number> {
  const names = await loadNames(db, { projectTags: tagIds });
  const found = tagIds.find((t) => names.projectTag(t).name.toLowerCase() === name.trim().toLowerCase());
  if (found === undefined) throw badRequest("The primary tag must be one of the project's tags");
  return found;
}

// ---- Projects ----

const createProjectTool = defineTool({
  name: "create_project",
  description: describe(
    "Creates a roadmap project in your current workspace, or the one workspaceId names (you become a project admin; give ownerId to make someone else its owner), optionally with its project tags (the first becomes the primary tag, which sets its colour).",
  ),
  input: z
    .object({
      ...projectCreateSchema.shape,
      ownerId: id.optional().describe("The owner (default: you); must be a member of the workspace"),
      workspaceId: id.optional().describe("The workspace (list_workspaces); your current one when omitted"),
      ...projectTagInputs,
    })
    .strict(),
  readOnly: false,
  handler: async (ctx, { workspaceId, tagIds, tags, ...input }) => {
    let resolved = NO_PROJECT_TAGS;
    const tagging = hasProjectTags({ tagIds, tags });
    const tagText = tagging ? ` with the tags ${await describeProjectTags(ctx.db, { tagIds, tags })}` : "";
    return shaped(
      await guarded({
        ctx,
        tool: "create_project",
        input: { ...input, ...(workspaceId === undefined ? {} : { workspaceId }), tagIds, tags },
        change: `Create the project “${input.name}”${tagText}.`,
        run: async (tx) => {
          const project = await createProject(tx, ctx.user, input, workspaceId === undefined ? undefined : await requireWorkspace(tx, ctx.user, workspaceId));
          if (!tagging) return project;
          const r = await resolveProjectTagInputs(tx, ctx, project.id, { tagIds, tags });
          resolved = r;
          await setProjectTags(tx, ctx.user, project.id, { tagIds: r.all });
          return (await getProjectDetail(tx, ctx.user, project.id)).project;
        },
      }),
      async (p) => ({ ...(await projectResult(ctx.db, ctx.user, p)), ...(tags?.length ? { tags: projectTagReport(resolved) } : {}) }),
    );
  },
});

const updateProjectTool = defineTool({
  name: "update_project",
  description: describe(
    "Updates a project's name, description, status, owner (project admins), pin or actual start and end dates, and adds or removes its project tags (project admins), in one call. Start and end dates change through preview_project_move and apply_project_move. Starting or completing a project is refused while it waits on unfinished projects, or while a project waiting on it is under way, completed or pinned but starts before it ends, unless breakChains is true, which removes those links.",
    { dates: true },
  ),
  input: z
    .object({ projectId, ...projectUpdateSchema.shape, ownerId: userRef.optional().describe('The owner: a user id or "me"'), ...projectTagChangeInputs })
    .strict(),
  readOnly: false,
  handler: async (ctx, { projectId: pid, ownerId, addTagIds, addTags, removeTagIds, removeTags, ...rest }) => {
    const patch = { ...rest, ...(ownerId === undefined ? {} : { ownerId: resolveUser(ctx.user, ownerId) }) };
    const change: ProjectTagChange = { addTagIds, addTags, removeTagIds, removeTags };
    const tagging = hasProjectTagChange(change);
    const patching = Object.keys(patch).length > 0;
    let resolved = NO_PROJECT_TAGS;
    const added = await describeProjectTags(ctx.db, { tagIds: addTagIds, tags: addTags });
    const removed = [...(removeTagIds?.length ? [await projectTagNames(ctx.db, removeTagIds)] : []), ...(removeTags ?? [])].join(", ");
    const tagText = [...(added ? [` add the tags ${added}`] : []), ...(removed ? [` remove the tags ${removed}`] : [])].join(";");
    return shaped(
      await guarded({
        ctx,
        tool: "update_project",
        input: { projectId: pid, ownerId, addTagIds, addTags, removeTagIds, removeTags, ...rest },
        change: `Update project ${pid}${tagText ? `:${tagText}` : ""}.`,
        run: async (tx) => {
          // The actual start and end dates are project dates too.
          if (patch.actualStartDate !== undefined || patch.actualEndDate !== undefined) await requireDatePermission(tx, ctx.user, [pid]);
          const updated = patching || !tagging ? await updateProject(tx, ctx.user, pid, patch) : null;
          if (!tagging) return updated!;
          const r = await resolveProjectTagInputs(tx, ctx, pid, { tagIds: addTagIds, tags: addTags });
          resolved = r;
          const current = (await getProjectDetail(tx, ctx.user, pid)).project.tagIds;
          const names = await loadNames(tx, { projectTags: current });
          const removeIds = new Set(removeTagIds ?? []);
          const removeNames = new Set((removeTags ?? []).map((n) => n.toLowerCase()));
          const next = [...new Set([...current, ...r.all])].filter((t) => !removeIds.has(t) && !removeNames.has(names.projectTag(t).name.toLowerCase()));
          await setProjectTags(tx, ctx.user, pid, { tagIds: next });
          return (await getProjectDetail(tx, ctx.user, pid)).project;
        },
      }),
      async (p) => ({ ...(await projectResult(ctx.db, ctx.user, p)), ...(addTags?.length ? { tags: projectTagReport(resolved) } : {}) }),
    );
  },
});

const setProjectTagsTool = defineTool({
  name: "set_project_tags",
  description: describe(
    "Replaces a project's whole tag set (project admins): existing project tags by id in tagIds, and by name in tags; both empty removes them all. To add or remove a few, use update_project's addTags and removeTags. The first tag becomes the primary tag, which sets the project's colour; primaryTagId or primaryTag picks another of the given tags. The result says which named tags were reused and which were created.",
  ),
  input: z
    .object({
      projectId,
      ...projectTagInputs,
      primaryTagId: id.nullable().optional().describe("One of the given tags, by id; omitted keeps the current primary tag"),
      primaryTag: tagName.optional().describe("One of the given tags, by name (instead of primaryTagId)"),
    })
    .strict()
    .refine((v) => v.tagIds !== undefined || v.tags !== undefined, { message: "Give tagIds and/or tags (empty lists remove every tag)", path: ["tagIds"] })
    .refine((v) => v.primaryTagId === undefined || v.primaryTag === undefined, { message: "Give primaryTagId or primaryTag, not both", path: ["primaryTag"] }),
  readOnly: false,
  handler: async (ctx, { projectId: pid, tagIds, tags, primaryTagId, primaryTag }) => {
    let resolved = NO_PROJECT_TAGS;
    const tagging = hasProjectTags({ tagIds, tags });
    return shaped(
      await guarded({
        ctx,
        tool: "set_project_tags",
        input: { projectId: pid, tagIds, tags, primaryTagId, primaryTag },
        change: tagging ? `Set the tags of project ${pid} to ${await describeProjectTags(ctx.db, { tagIds, tags })}.` : `Remove every tag from project ${pid}.`,
        run: async (tx) => {
          const r = await resolveProjectTagInputs(tx, ctx, pid, { tagIds, tags });
          resolved = r;
          const primary = primaryTag === undefined ? primaryTagId : await primaryByName(tx, r.all, primaryTag);
          await setProjectTags(tx, ctx.user, pid, { tagIds: r.all, ...(primary === undefined ? {} : { primaryTagId: primary }) });
          return (await getProjectDetail(tx, ctx.user, pid)).project;
        },
      }),
      async (p) => ({ ...(await projectResult(ctx.db, ctx.user, p)), ...(tags?.length ? { tags: projectTagReport(resolved) } : {}) }),
    );
  },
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
    const conflictRefs = await projectRefs(db, user, preview.conflicts.flatMap((c) => (c.waitsOn === undefined ? [c.projectId] : [c.projectId, c.waitsOn])));
    return {
      changes: await shapeChanges(db, user, preview.changes),
      conflicts: preview.conflicts.map((c) => ({
        project: conflictRefs.get(c.projectId)!,
        requiredStart: c.requiredStart,
        ...(c.waitsOn === undefined ? {} : { waitsOnCompleted: conflictRefs.get(c.waitsOn) }),
      })),
      shiftedPhases: preview.shiftedPhases,
      shiftedTasks: await shiftedTasks(db, user, taskIds),
      ...(preview.conflicts.length > 0 ? { canApply: false, whyNot: "Resolve the conflicts first: unpin those projects or pick other dates (a project can't start before an active or completed project it waits on ends)." } : await datePermission(db, user, pid)),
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
    "Adds a phase at the end of a project, unscheduled (no dates; schedule it afterwards with preview_phase_move and apply_phase_move, giving both dates), or a column on your Personal Board. Only the project's owner, a project admin or a system admin can add a phase to a roadmap project.",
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

const linkTeamBoardPhaseTool = defineTool({
  name: "link_team_board_phase",
  description: describe(
    "Links one of the Team Board's own columns (get_team_board, project null) to a roadmap project of the same workspace: the phase and all its tasks become that project's last phase, still unscheduled, so they stay on the Team Board under the project's name until the phase is scheduled. unlink_team_board_phase takes it back. Only the project's owner, a project admin or a system admin can link a phase to it.",
    { dates: true },
  ),
  input: z.object({ phaseId, projectId }).strict(),
  readOnly: false,
  handler: async (ctx, { phaseId: phid, projectId: pid }) =>
    shaped(
      await guarded({
        ctx,
        tool: "link_team_board_phase",
        input: { phaseId: phid, projectId: pid },
        change: `Link Team Board phase ${phid}, with its tasks, to project ${pid}.`,
        dateProjects: async () => [pid],
        run: (tx) => linkBoardPhase(tx, ctx.user, phid, { projectId: pid }),
      }),
      (r) => ({ phase: shapePhaseBrief(r), batchId: r.batchId }),
    ),
});

const unlinkTeamBoardPhaseTool = defineTool({
  name: "unlink_team_board_phase",
  description: describe(
    "Takes a roadmap project's unscheduled phase, with all its tasks, out of the project and back to its workspace's Team Board as a column with no project (get_team_board, project null), before beforePhaseId among those columns or at their end. The links it waits on go, since the board has no phase links. Only the project's owner, a project admin or a system admin can take a phase off it.",
    { dates: true },
  ),
  input: z.object({ phaseId, beforePhaseId: id.optional().describe("One of the board's own columns to put it before; the end by default") }).strict(),
  readOnly: false,
  handler: async (ctx, { phaseId: phid, beforePhaseId }) => {
    // The project it leaves, read before the move (afterwards it is on the board).
    let leaves = 0;
    return shaped(
      await guarded({
        ctx,
        tool: "unlink_team_board_phase",
        input: { phaseId: phid, beforePhaseId },
        change: `Take phase ${phid}, with its tasks, out of its project to the Team Board.`,
        dateProjects: async () => [leaves],
        run: async (tx) => {
          leaves = (await getPhaseRow(tx, phid)).project_id;
          return unlinkBoardPhase(tx, ctx.user, phid, beforePhaseId === undefined ? {} : { beforePhaseId });
        },
      }),
      (r) => ({ phase: shapePhaseBrief(r), batchId: r.batchId }),
    );
  },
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
  description: describe("Sets the order of a project's phases (or your Personal Board's columns); list every phase exactly once."),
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

/**
 * Archives a whole phase with its tasks, or restores it. Every task it archives or restores is in
 * the call's audit rows, so other users' tasks need approval as for archive_task; a restore that
 * pushes phases later through their links is a date change, kept to owners and admins.
 */
const archivePhaseTool = defineTool({
  name: "archive_phase",
  description: describe(
    "Archives a phase with all its tasks and sub-tasks (editors, as for deleting a phase): they leave every view, each keeping its status, owner, tags and sub-tasks, and nothing is deleted. Its links to other phases stop counting until it is restored. restore: true brings an archived phase (list_archived) back to its place in the project with exactly the tasks archived along with it; tasks archived on their own before stay archived. A restored scheduled phase may push phases that wait on it later.",
    { dates: true, approval: true },
  ),
  input: z.object({ phaseId, restore: z.boolean().default(false).describe("true restores the archived phase instead"), ...confirmationInput }).strict(),
  readOnly: false,
  handler: async (ctx, input) =>
    shaped(
      await guarded({
        ctx,
        tool: "archive_phase",
        input,
        change: input.restore ? `Restore phase ${input.phaseId} with its tasks from the archive.` : `Archive phase ${input.phaseId} with all its tasks.`,
        // The tasks it archives or restores are found in its audit rows.
        tasks: async () => [],
        run: (tx) => (input.restore ? restorePhase(tx, ctx.user, input.phaseId) : archivePhase(tx, ctx.user, input.phaseId)),
      }),
      async (r) => {
        const phase = await getPhaseRow(ctx.db, input.phaseId, { archived: true });
        return {
          phase: { id: phase.id, name: phase.name, projectId: phase.project_id },
          ...(input.restore ? { restored: true } : { archived: true }),
          phaseChanges: r.phaseChanges,
          reminderChanges: r.reminderChanges,
          phases: r.phases.map(shapePhaseBrief),
          batchId: r.batchId,
        };
      },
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
  description: describe("Removes a dependency between two phases (dates stay; a phase it held may become unblocked).", { dates: true }),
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
  linkTeamBoardPhaseTool,
  unlinkTeamBoardPhaseTool,
  updatePhaseTool,
  reorderPhasesTool,
  archivePhaseTool,
  previewPhaseMoveTool,
  applyPhaseMoveTool,
  addPhaseDependencyTool,
  removePhaseDependencyTool,
  markNotificationsRead,
];
