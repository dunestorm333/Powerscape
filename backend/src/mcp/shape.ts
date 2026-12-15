import { z } from "zod";
import type { TaskDTO } from "@powerscape/shared";
import type { DB } from "../db/postgres.js";

/**
 * Helpers that turn the app's DTOs (which carry ids) into MCP results that carry ids and names, so
 * a client can both read them and follow up. Names are looked up only for things the result
 * already came from a service that checked access, so they add nothing the user can't see.
 */

export interface Ref {
  id: number;
  name: string;
}

// ---- Paging ----

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

/** `limit` and `offset` for an offset-paged list. */
export const pageInput = {
  limit: z.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT).describe(`Items per page (default ${DEFAULT_LIMIT}, at most ${MAX_LIMIT})`),
  offset: z.number().int().min(0).default(0).describe("Items to skip: a previous page's nextOffset"),
};

export interface Paged<T> {
  items: T[];
  /** Items in the whole (filtered) list. */
  total: number;
  /** Pass as `offset` for the next page; null on the last page. */
  nextOffset: number | null;
}

export function paginate<T>(all: readonly T[], { limit, offset }: { limit: number; offset: number }): Paged<T> {
  const items = all.slice(offset, offset + limit);
  return { items, total: all.length, nextOffset: offset + items.length < all.length ? offset + items.length : null };
}

// ---- Names ----

export interface NameIds {
  users?: Iterable<number | null>;
  projects?: Iterable<number>;
  phases?: Iterable<number>;
  tags?: Iterable<number>;
  projectTags?: Iterable<number>;
}

export interface Names {
  user(id: number | null): Ref | null;
  project(id: number): Ref;
  phase(id: number): Ref;
  tag(id: number): Ref;
  projectTag(id: number): Ref;
}

const ids = (values: Iterable<number | null> | undefined) => [...new Set([...(values ?? [])].filter((v): v is number => v !== null))];

/** Personal boards and the backlog are hidden projects; they are named as the app shows them. */
const hiddenProjectName = (row: { name: string; personal_owner_id: number | null; is_backlog: boolean }) =>
  row.personal_owner_id !== null ? "Personal Board" : row.is_backlog ? "Backlog" : row.name;

export async function loadNames(db: DB, wanted: NameIds): Promise<Names> {
  const userIds = ids(wanted.users);
  const projectIds = ids(wanted.projects);
  const phaseIds = ids(wanted.phases);
  const tagIds = ids(wanted.tags);
  const projectTagIds = ids(wanted.projectTags);
  const users = new Map(
    userIds.length === 0
      ? []
      : (await db<{ id: number; display_name: string }[]>`SELECT id, display_name FROM users WHERE id = ANY(${userIds}::int[])`).map((r) => [r.id, r.display_name]),
  );
  const projects = new Map(
    projectIds.length === 0
      ? []
      : (
          await db<{ id: number; name: string; personal_owner_id: number | null; is_backlog: boolean }[]>`
            SELECT id, name, personal_owner_id, is_backlog FROM projects WHERE id = ANY(${projectIds}::int[])`
        ).map((r) => [r.id, hiddenProjectName(r)]),
  );
  const phases = new Map(
    phaseIds.length === 0
      ? []
      : (await db<{ id: number; name: string }[]>`SELECT id, name FROM project_phases WHERE id = ANY(${phaseIds}::int[])`).map((r) => [r.id, r.name]),
  );
  const tags = new Map(
    tagIds.length === 0 ? [] : (await db<{ id: number; name: string }[]>`SELECT id, name::text AS name FROM tags WHERE id = ANY(${tagIds}::int[])`).map((r) => [r.id, r.name]),
  );
  const projectTags = new Map(
    projectTagIds.length === 0
      ? []
      : (await db<{ id: number; name: string }[]>`SELECT id, name::text AS name FROM project_tags WHERE id = ANY(${projectTagIds}::int[])`).map((r) => [r.id, r.name]),
  );
  const ref = (map: Map<number, string>, id: number, fallback: string): Ref => ({ id, name: map.get(id) ?? fallback });
  return {
    user: (id) => (id === null ? null : ref(users, id, "Former member")),
    project: (id) => ref(projects, id, ""),
    phase: (id) => ref(phases, id, ""),
    tag: (id) => ref(tags, id, ""),
    projectTag: (id) => ref(projectTags, id, ""),
  };
}

// ---- Tasks ----

export interface SubtaskSummary {
  id: number;
  title: string;
  status: TaskDTO["status"];
  owner: Ref | null;
  orderIndex: number;
  /** In full (get_task): the sub-task's description, Markdown. */
  description?: string;
  /** Elsewhere: present when the sub-task has a description, which get_task returns. */
  hasDescription?: true;
}

/** A task as MCP results show it: the DTO's fields with names beside the ids. */
export interface TaskResult {
  id: number;
  title: string;
  description?: string;
  /** Where the description is left out: present when the task has one, which get_task returns. */
  hasDescription?: true;
  status: TaskDTO["status"];
  /** "low", "medium" or "high", or null for none; always null for sub-tasks. */
  priority: TaskDTO["priority"];
  /** The task's workspace; null on the Personal Board. */
  workspaceId: number | null;
  project: Ref;
  phase: Ref;
  /** The task this is a sub-task of, or null for a top-level task. */
  parentId: number | null;
  owner: Ref | null;
  tags: Ref[];
  /** Sub-tasks only, when they have any: tags kept from when it was a task, inert until it is promoted. */
  keptTags?: Ref[];
  /** "YYYY-MM-DDTHH:mm" in the workspace's time zone, or null. */
  reminderAt: string | null;
  dueStatus: TaskDTO["dueStatus"];
  isPinned: boolean;
  isBacklog: boolean;
  /** The root of the link group sharing this task's sub-task list (its own id on the root); null when not linked. */
  linkRootId: number | null;
  /** The other tasks of its link group, root first; empty when not linked. */
  linkedIds: number[];
  /** The tasks this one waits on, when there are any: it is blocked while any of them is open. */
  blockedBy?: BlockerResult[];
  /** The phases this one waits on, when there are any: it is blocked while any of them has an open task. */
  blockedByPhases?: PhaseBlockerResult[];
  /** The tasks that wait on this one, when there are any. */
  blocking?: BlockerResult[];
  orderIndex: number;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Top-level tasks only: their sub-tasks, in order. */
  subtasks?: SubtaskSummary[];
}

/** One end of a blocker link; a task the user can't see has no title. */
export interface BlockerResult {
  taskId: number;
  title: string;
  done: boolean;
  available: boolean;
}

/** A phase a task waits on; one the user can't see has no names. */
export interface PhaseBlockerResult {
  phaseId: number;
  name: string;
  projectName: string;
  done: boolean;
  available: boolean;
}

const phaseBlockerRefs = (refs: TaskDTO["blockedByPhases"]): PhaseBlockerResult[] =>
  refs.map((r) => ({ phaseId: r.phaseId, name: r.title, projectName: r.projectName, done: r.done, available: r.available }));

const blockerRefs = (refs: TaskDTO["blockedBy"]): BlockerResult[] =>
  refs.map((r) => ({ taskId: r.taskId, title: r.title, done: r.done, available: r.available }));

export function namesForTasks(db: DB, tasks: readonly TaskDTO[]): Promise<Names> {
  return loadNames(db, {
    users: tasks.map((t) => t.ownerId),
    projects: tasks.map((t) => t.projectId),
    phases: tasks.map((t) => t.phaseId),
    tags: tasks.flatMap((t) => [...t.tagIds, ...t.keptTagIds]),
  });
}

/** A description, or a flag saying there is one to read, so a reader doesn't take a task as undescribed. */
const descriptionOf = (t: TaskDTO, full: boolean): { description?: string; hasDescription?: true } =>
  full ? { description: t.description } : t.description.trim() !== "" ? { hasDescription: true } : {};

/**
 * Shapes `tasks` for a result. `all` is where sub-tasks are found (usually the same list, before
 * any filter), so a top-level task lists every sub-task it has. `withDescription` includes the
 * tasks' descriptions, `withSubtaskDescriptions` their sub-tasks'; otherwise each is flagged by
 * `hasDescription`.
 */
export function shapeTasks(
  tasks: readonly TaskDTO[],
  names: Names,
  {
    all = tasks,
    withDescription = false,
    withSubtaskDescriptions = false,
  }: { all?: readonly TaskDTO[]; withDescription?: boolean; withSubtaskDescriptions?: boolean } = {},
): TaskResult[] {
  const children = new Map<number, TaskDTO[]>();
  for (const t of all) if (t.parentId !== null) children.set(t.parentId, [...(children.get(t.parentId) ?? []), t]);
  return tasks.map((t) => ({
    id: t.id,
    title: t.title,
    ...descriptionOf(t, withDescription),
    status: t.status,
    priority: t.priority,
    workspaceId: t.workspaceId,
    project: names.project(t.projectId),
    phase: names.phase(t.phaseId),
    parentId: t.parentId,
    owner: names.user(t.ownerId),
    tags: t.tagIds.map((id) => names.tag(id)),
    ...(t.keptTagIds.length > 0 ? { keptTags: t.keptTagIds.map((id) => names.tag(id)) } : {}),
    reminderAt: t.reminderAt,
    dueStatus: t.dueStatus,
    isPinned: t.isPinned,
    isBacklog: t.isBacklog,
    linkRootId: t.linkRootId,
    linkedIds: t.linkedIds,
    ...(t.blockedBy.length > 0 ? { blockedBy: blockerRefs(t.blockedBy) } : {}),
    ...(t.blockedByPhases.length > 0 ? { blockedByPhases: phaseBlockerRefs(t.blockedByPhases) } : {}),
    ...(t.blocking.length > 0 ? { blocking: blockerRefs(t.blocking) } : {}),
    orderIndex: t.orderIndex,
    completedAt: t.completedAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    ...(t.parentId === null
      ? {
          subtasks: (children.get(t.id) ?? [])
            .sort((a, b) => a.orderIndex - b.orderIndex || a.id - b.id)
            .map((s) => ({
              id: s.id,
              title: s.title,
              status: s.status,
              owner: names.user(s.ownerId),
              orderIndex: s.orderIndex,
              ...descriptionOf(s, withSubtaskDescriptions),
            })),
        }
      : {}),
  }));
}

/**
 * The tasks a list shows: every top-level task that matches, and every matching sub-task whose
 * parent isn't listed itself (it is already under its parent's `subtasks`).
 */
export function listedTasks(matching: readonly TaskDTO[]): TaskDTO[] {
  const listed = new Set(matching.filter((t) => t.parentId === null).map((t) => t.id));
  return matching.filter((t) => t.parentId === null || !listed.has(t.parentId));
}

const described = (t: { description?: string; hasDescription?: true }) => (t.hasDescription || t.description?.trim() ? { hasDescription: true as const } : {});

/** A task with only what a reader usually needs, for lists where size matters. */
export function compactTask(t: TaskResult) {
  return {
    id: t.id,
    title: t.title,
    ...described(t),
    status: t.status,
    ...(t.priority === null ? {} : { priority: t.priority }),
    owner: t.owner,
    project: t.project,
    phase: t.phase,
    ...(t.parentId === null ? {} : { parentId: t.parentId }),
    ...(t.tags.length > 0 ? { tags: t.tags.map((g) => g.name) } : {}),
    ...(t.reminderAt === null ? {} : { reminderAt: t.reminderAt, dueStatus: t.dueStatus }),
    ...(t.subtasks?.length
      ? { subtasks: t.subtasks.map((s) => ({ id: s.id, title: s.title, status: s.status, owner: s.owner?.name ?? null, ...described(s) })) }
      : {}),
  };
}
