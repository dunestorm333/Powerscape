import {
  ACTIVITY_PAGE_SIZE,
  type ActivityActorDTO,
  type ActivityCause,
  type ActivityChange,
  type ActivityDates,
  type ActivityEntryDTO,
  type ActivityPageDTO,
  type ActivityPlace,
  type ActivityRef,
  type ActivityTagRef,
  type SubtaskAction,
} from "@powerscape/shared";
import { readTransaction, type DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireProjectRole } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { getProjectRow } from "./projectService.js";
import { getTaskRow } from "./phaseService.js";

/**
 * Activity logs: a task's and a project's history, read from `audit_log` and turned
 * into display records. One entry per (batch, subject): every row of one action that touches the
 * same task or project reads as one entry. Rows written by an undo or redo (`undoes_batch`) are
 * never entries; the action they reverted carries `undone` instead (`undone_by_batch`).
 *
 * The whole log is built in memory (the entry count, the order-only filtering and the causes need
 * every batch the log touches), then paged newest first by the entry's first audit row id.
 */

/** An audit row as the log reads it: snapshots without their descriptions (only "edited" is shown). */
interface LogRow {
  id: number;
  user_id: number | null;
  batch_id: string;
  action: string;
  entity_type: string;
  entity_id: number;
  old_values: any;
  new_values: any;
  description_changed: boolean;
  created_at: string;
  undone_by_batch: string | null;
  /** The name of the API key the row was written through (an MCP call), kept after revocation. */
  via_key: string | null;
}

interface Batch {
  id: string;
  rows: LogRow[];
  /** The row of the user's own action: the subject everything else in the batch happened for. */
  primary: LogRow;
}

type Subject = { type: "task" | "project"; id: number };

interface Draft {
  key: string;
  batch: Batch;
  subject: Subject;
  changes: ActivityChange[];
  firstRowId: number;
  createdAt: string;
  userId: number | null;
  undoneBy: string | null;
  viaKey: string | null;
}

// ---- Loading ----

async function loadBatches(db: DB, batchIds: string[]): Promise<Batch[]> {
  if (batchIds.length === 0) return [];
  const rows = await db<LogRow[]>`
    SELECT a.id, a.user_id, a.batch_id, a.action, a.entity_type, a.entity_id,
           a.old_values - 'description' AS old_values, a.new_values - 'description' AS new_values,
           (a.old_values -> 'description') IS DISTINCT FROM (a.new_values -> 'description') AS description_changed,
           a.created_at, a.undone_by_batch, k.name AS via_key
    FROM audit_log a LEFT JOIN api_keys k ON k.id = a.api_key_id
    WHERE a.batch_id = ANY(${batchIds}::text[]) ORDER BY a.id`;
  const byBatch = new Map<string, LogRow[]>();
  for (const r of rows) {
    const list = byBatch.get(r.batch_id);
    if (list) list.push(r);
    else byBatch.set(r.batch_id, [r]);
  }
  return [...byBatch].map(([id, rows]) => ({ id, rows, primary: pickPrimary(rows) }));
}

interface Names {
  tasks: Map<number, string>;
  phases: Map<number, string>;
  projects: Map<number, { name: string; is_backlog: boolean; personal_owner_id: number | null }>;
  users: Map<number, { display_name: string; avatar_url: string | null; accent_color: string | null }>;
  tags: Map<number, { name: string; color: string }>;
  /** Snapshot names, for things deleted since. */
  taskSnapshots: Map<number, string>;
  phaseSnapshots: Map<number, string>;
}

const ids = (set: Set<number>) => [...set].filter((id) => Number.isInteger(id));

async function loadNames(db: DB, batches: Batch[], undoUsers: (number | null)[]): Promise<Names> {
  const tasks = new Set<number>();
  const phases = new Set<number>();
  const projects = new Set<number>();
  const users = new Set<number>(undoUsers.filter((id): id is number => id !== null));
  const tags = new Set<number>();
  const taskSnapshots = new Map<number, string>();
  const phaseSnapshots = new Map<number, string>();
  const add = (set: Set<number>, v: unknown) => {
    if (typeof v === "number") set.add(v);
  };
  // Oldest first, so a deleted task's or phase's name is the last one it had.
  for (const b of [...batches].sort((x, y) => x.rows[0]!.id - y.rows[0]!.id)) {
    for (const r of b.rows) {
      add(users, r.user_id);
      for (const v of [r.old_values, r.new_values]) {
        if (!v || typeof v !== "object") continue;
        add(projects, v.project_id);
        add(tasks, v.task_id);
        if (r.entity_type === "task") {
          add(tasks, r.entity_id);
          add(tasks, v.parent_id);
          add(tasks, v.linked_with_id);
          add(phases, v.phase_id);
          add(users, v.owner_id);
          if (typeof v.title === "string") taskSnapshots.set(r.entity_id, v.title);
        } else if (r.entity_type === "phase") {
          add(phases, r.entity_id);
          if (typeof v.name === "string") phaseSnapshots.set(r.entity_id, v.name);
        } else if (r.entity_type === "phase_dependency") {
          add(phases, v.source_phase_id);
          add(phases, v.target_phase_id);
        } else if (r.entity_type === "dependency") {
          add(projects, v.sourceProjectId);
          add(projects, v.targetProjectId);
        } else if (r.entity_type === "project") {
          add(projects, r.entity_id);
        } else if (r.entity_type === "task_tags") {
          for (const t of v.tag_ids ?? []) add(tags, t);
        }
        if (r.entity_type === "task_subscriber" || r.entity_type === "subscriber" || r.entity_type === "project_member") {
          add(users, v.user_id);
        }
      }
    }
  }
  const projectRows = await db<{ id: number; name: string; is_backlog: boolean; personal_owner_id: number | null }[]>`
    SELECT id, name, is_backlog, personal_owner_id FROM projects WHERE id = ANY(${ids(projects)}::int[])`;
  for (const p of projectRows) if (p.personal_owner_id !== null) users.add(p.personal_owner_id);
  const taskRows = await db<{ id: number; title: string }[]>`SELECT id, title FROM tasks WHERE id = ANY(${ids(tasks)}::int[])`;
  const phaseRows = await db<{ id: number; name: string }[]>`SELECT id, name FROM project_phases WHERE id = ANY(${ids(phases)}::int[])`;
  const userRows = await db<{ id: number; display_name: string; avatar_url: string | null; accent_color: string | null }[]>`
    SELECT id, display_name, avatar_url, accent_color FROM users WHERE id = ANY(${ids(users)}::int[])`;
  const tagRows = await db<{ id: number; name: string; color: string }[]>`SELECT id, name, color FROM tags WHERE id = ANY(${ids(tags)}::int[])`;
  return {
    tasks: new Map(taskRows.map((t) => [t.id, t.title])),
    phases: new Map(phaseRows.map((p) => [p.id, p.name])),
    projects: new Map(projectRows.map((p) => [p.id, p])),
    users: new Map(userRows.map((u) => [u.id, u])),
    tags: new Map(tagRows.map((t) => [t.id, t])),
    taskSnapshots,
    phaseSnapshots,
  };
}

// ---- Reading rows ----

/** Task fields that are bookkeeping, never a change of their own. */
const TASK_BOOKKEEPING = new Set(["updated_at", "completed_at", "reminder_sent_for", "twin_id", "created_at"]);
const PHASE_BOOKKEEPING = new Set(["updated_at", "created_at"]);

/** The fields a row changed (description through its flag, since snapshots come without it). */
function changedKeys(r: LogRow, ignore: Set<string>): string[] {
  const old = r.old_values ?? {};
  const now = r.new_values ?? {};
  const keys = new Set([...Object.keys(old), ...Object.keys(now)]);
  const changed = [...keys].filter((k) => !ignore.has(k) && JSON.stringify(old[k]) !== JSON.stringify(now[k]));
  if (r.description_changed && r.old_values && r.new_values) changed.push("description");
  return changed;
}

const CLEANUP = new Set(["task_deleted", "task_subscriber_removed", "phase_dependency_removed", "project_start_extended"]);

/**
 * How likely a row is to be the user's own action rather than a consequence of it (lower is
 * likelier): a deleted sub-task, a removed override or link, an extended project start or an
 * archived sub-task go with something else; renumbering and unblocking are the system's.
 */
function rank(r: LogRow): number {
  if (CLEANUP.has(r.action)) return r.action === "task_deleted" && r.old_values?.parent_id === null ? 0 : 1;
  if (r.action === "task_updated") {
    const keys = changedKeys(r, TASK_BOOKKEEPING);
    if (keys.length === 0) return 3;
    if (keys.every((k) => k === "order_index")) return 2;
    if (r.old_values.parent_id !== null && keys.every((k) => k === "archived_at")) return 1;
  }
  if (r.action === "phase_updated") {
    const keys = changedKeys(r, PHASE_BOOKKEEPING);
    if (keys.length === 0) return 3;
    if (keys.every((k) => k === "order_index" || k === "unblocked_at")) return 2;
  }
  return 0;
}

/**
 * The batch's primary row: the subject the user acted on. Deleting a phase and linking two tasks
 * write their own row late, so they are found by kind; otherwise the earliest row of the best rank.
 */
function pickPrimary(rows: LogRow[]): LogRow {
  const deletedPhase = rows.find((r) => r.action === "phase_deleted");
  if (deletedPhase) return deletedPhase;
  // Restoring a phase makes room for it (renumbering others) before its own row.
  const archivedPhase = rows.find((r) => r.action === "phase_updated" && (r.old_values.archived_at ?? null) !== (r.new_values.archived_at ?? null));
  if (archivedPhase) return archivedPhase;
  const linked = rows.find(
    (r) => r.action === "task_updated" && r.old_values.linked_with_id === null && r.new_values.linked_with_id !== null,
  );
  if (linked) return linked;
  let best = rows[0]!;
  let bestRank = rank(best);
  for (const r of rows) {
    const rk = rank(r);
    if (rk < bestRank) {
      best = r;
      bestRank = rk;
    }
  }
  return best;
}

/** The task a task-related row is about, or null for other rows. */
function taskOf(r: LogRow): number | null {
  if (r.entity_type === "task" || r.entity_type === "task_tags") return r.entity_id;
  if (r.entity_type === "task_subscriber" || r.entity_type === "attachment") return (r.new_values ?? r.old_values)?.task_id ?? null;
  return null;
}

const isTaskRow = (r: LogRow) => taskOf(r) !== null;

/** The project a project-level row (the project itself, its phases, members, subscribers, links) belongs to. */
function projectRowBelongsTo(r: LogRow, projectId: number): boolean {
  const values = [r.old_values, r.new_values].filter((v) => v && typeof v === "object");
  switch (r.entity_type) {
    case "project":
      return r.entity_id === projectId;
    case "phase":
    case "phase_dependency":
    case "subscriber":
    case "project_member":
    case "project_tags":
      return values.some((v) => v.project_id === projectId);
    case "dependency":
      return values.some((v) => v.sourceProjectId === projectId || v.targetProjectId === projectId);
    default:
      return false;
  }
}

const taskInProject = (r: LogRow, projectId: number) =>
  isTaskRow(r) && [r.old_values, r.new_values].some((v) => v && typeof v === "object" && v.project_id === projectId);

// ---- Turning rows into changes ----

class Reader {
  constructor(private names: Names) {}

  task(id: number): ActivityRef {
    return { id, name: this.names.tasks.get(id) ?? this.names.taskSnapshots.get(id) ?? "Deleted task" };
  }

  phase(id: number, snapshotName?: string): ActivityRef {
    return { id, name: this.names.phases.get(id) ?? snapshotName ?? this.names.phaseSnapshots.get(id) ?? "Deleted phase" };
  }

  project(id: number): ActivityRef {
    return { id, name: this.names.projects.get(id)?.name ?? "Deleted project" };
  }

  user(id: number): ActivityRef {
    return { id, name: this.names.users.get(id)?.display_name ?? "Former member" };
  }

  actor(id: number | null): ActivityActorDTO {
    const u = id === null ? undefined : this.names.users.get(id);
    if (!u) return { id: null, name: "Former member", avatarUrl: null, accentColor: null };
    return { id: id!, name: u.display_name, avatarUrl: u.avatar_url, accentColor: u.accent_color };
  }

  place(v: { project_id: number; phase_id: number }): ActivityPlace {
    const phase = this.phase(v.phase_id);
    const project = this.names.projects.get(v.project_id);
    if (project?.is_backlog) return { kind: "backlog", phase };
    if (project && project.personal_owner_id !== null) return { kind: "personal", owner: this.user(project.personal_owner_id), phase };
    return { kind: "project", project: this.project(v.project_id), phase };
  }

  tag(id: number, snapshots: { id: number; name: string; color: string }[] | undefined): ActivityTagRef {
    const current = this.names.tags.get(id);
    if (current) return { id, name: current.name, color: current.color };
    const snap = snapshots?.find((t) => t.id === id);
    return { id, name: snap?.name ?? "Deleted tag", color: snap?.color ?? "#71717a" };
  }

  /** A task's own changes in one row. Order-only renumbering is kept only for the batch's own action. */
  taskChanges(r: LogRow, primary: boolean): ActivityChange[] {
    const old = r.old_values;
    const now = r.new_values;
    switch (r.action) {
      case "task_created":
        return [{ type: "task_created", place: this.place(now), parent: now.parent_id === null ? null : this.task(now.parent_id) }];
      case "task_updated":
        return this.taskUpdate(r, primary);
      case "task_tags_updated": {
        const before = new Set<number>(old?.tag_ids ?? []);
        const after = new Set<number>(now?.tag_ids ?? []);
        const added = [...after].filter((id) => !before.has(id)).map((id) => this.tag(id, now?.tags));
        const removed = [...before].filter((id) => !after.has(id)).map((id) => this.tag(id, old?.tags));
        return added.length + removed.length === 0 ? [] : [{ type: "tags", added, removed }];
      }
      case "task_subscriber_added":
      case "task_subscriber_updated":
      case "task_subscriber_removed": {
        const v = now ?? old;
        const action = r.action === "task_subscriber_added" ? "added" : r.action === "task_subscriber_updated" ? "changed" : "removed";
        return [{ type: "task_subscriber", action, user: this.user(v.user_id), role: v.subscriber_role ?? null, excluded: v.is_excluded === true }];
      }
      case "attachment_added":
        return [{ type: "attachment", action: "added", fileName: now.file_name }];
      default:
        return [];
    }
  }

  private taskUpdate(r: LogRow, primary: boolean): ActivityChange[] {
    const old = r.old_values;
    const now = r.new_values;
    const keys = new Set(changedKeys(r, TASK_BOOKKEEPING));
    const changes: ActivityChange[] = [];
    const reparented = keys.has("parent_id");
    if (reparented) {
      if (now.parent_id !== null) changes.push({ type: "nested", into: this.task(now.parent_id) });
      else changes.push({ type: "promoted", from: this.task(old.parent_id) });
    } else if (keys.has("phase_id") || keys.has("project_id")) {
      changes.push({ type: "moved", from: this.place(old), to: this.place(now) });
    }
    if (keys.has("status")) changes.push({ type: "status", from: old.status, to: now.status });
    // A snapshot from before tasks had a priority has none.
    if (keys.has("priority") && (old.priority ?? null) !== (now.priority ?? null)) {
      changes.push({ type: "priority", from: old.priority ?? null, to: now.priority ?? null });
    }
    if (keys.has("owner_id")) {
      changes.push({
        type: "owner",
        from: old.owner_id === null ? null : this.user(old.owner_id),
        to: now.owner_id === null ? null : this.user(now.owner_id),
      });
    }
    if (keys.has("reminder_at")) changes.push({ type: "reminder", from: old.reminder_at, to: now.reminder_at });
    if (keys.has("title")) changes.push({ type: "title_edited" });
    if (keys.has("description")) changes.push({ type: "description_edited" });
    if (keys.has("is_pinned")) changes.push({ type: "pinned", pinned: now.is_pinned === true });
    if (keys.has("linked_with_id")) {
      if (old.linked_with_id !== null) changes.push({ type: "unlinked", with: this.task(old.linked_with_id) });
      if (now.linked_with_id !== null) changes.push({ type: "linked", with: this.task(now.linked_with_id) });
    }
    if (keys.has("archived_at")) changes.push(now.archived_at === null ? { type: "restored" } : { type: "archived" });
    // A reorder is shown only when it is the whole action: the order changes that go with a move,
    // a restore or another task's drag are noise.
    if (changes.length === 0 && keys.has("order_index") && primary) changes.push({ type: "reordered" });
    return changes;
  }

  /**
   * What a task's link row adds to the log of the root it joined or left: the root's own row
   * doesn't change (members point at it), so its log names the member from theirs. Skipped when
   * the root's row in the batch shows the link itself (links made before link groups were pairs).
   */
  memberLink(r: LogRow, rootId: number, batch: Batch): ActivityChange | null {
    if (r.action !== "task_updated") return null;
    const old = r.old_values.linked_with_id ?? null;
    const now = r.new_values.linked_with_id ?? null;
    if (old === now || (old !== rootId && now !== rootId)) return null;
    const own = batch.rows.some(
      (x) => x.entity_type === "task" && x.entity_id === rootId && x.action === "task_updated" && (x.old_values.linked_with_id ?? null) !== (x.new_values.linked_with_id ?? null),
    );
    if (own) return null;
    return now === rootId ? { type: "linked", with: this.task(r.entity_id) } : { type: "unlinked", with: this.task(r.entity_id) };
  }

  /** The summary line a sub-task's row adds to its parent's log, if any. */
  subtaskAction(r: LogRow, parentId: number, primary: boolean): SubtaskAction | null {
    const old = r.old_values;
    const now = r.new_values;
    if (r.action === "task_created") return now.parent_id === parentId ? "added" : null;
    if (r.action === "task_deleted") return old.parent_id === parentId ? "removed" : null;
    if (r.action !== "task_updated") return null;
    if (old.parent_id !== parentId && now.parent_id === parentId) return "nested";
    if (old.parent_id === parentId && now.parent_id !== parentId) return now.parent_id === null ? "promoted" : "removed";
    if (old.parent_id !== parentId) return null;
    if (old.status !== "done" && now.status === "done") return "completed";
    if (old.status === "done" && now.status !== "done") return "reopened";
    const keys = changedKeys(r, TASK_BOOKKEEPING);
    if (primary && keys.length > 0 && keys.every((k) => k === "order_index")) return "reordered";
    return null;
  }

  /** A project-level row's changes: the project, its members, subscribers, links and phases. */
  projectChanges(r: LogRow, projectId: number, batch: Batch, primary: boolean): ActivityChange[] {
    const old = r.old_values;
    const now = r.new_values;
    switch (r.action) {
      case "project_created":
        return [{ type: "project_created" }];
      case "project_updated":
        return this.projectUpdate(r);
      case "project_moved":
        return [
          {
            type: "project_shifted",
            from: { start: old.startDate, end: old.predictedEndDate },
            to: { start: now.startDate, end: now.predictedEndDate },
            projectsMoved: batch.rows.filter((x) => x.action === "project_moved").length,
          },
        ];
      case "project_start_extended":
        return [
          {
            type: "project_dates",
            from: { start: old.startDate, end: old.predictedEndDate ?? null },
            to: { start: now.startDate, end: now.predictedEndDate ?? null },
          },
        ];
      case "project_tags_updated": {
        const snap = (v: any, id: number): ActivityTagRef => {
          const t = v?.tags?.find((x: { id: number }) => x.id === id);
          return { id, name: t?.name ?? "Deleted tag", color: t?.color ?? "#71717a" };
        };
        const before = new Set<number>(old?.tag_ids ?? []);
        const after = new Set<number>(now?.tag_ids ?? []);
        const changes: ActivityChange[] = [];
        const added = [...after].filter((id) => !before.has(id)).map((id) => snap(now, id));
        const removed = [...before].filter((id) => !after.has(id)).map((id) => snap(old, id));
        if (added.length + removed.length > 0) changes.push({ type: "project_tags", added, removed });
        const from = old?.primary_tag_id ?? null;
        const to = now?.primary_tag_id ?? null;
        if (from !== to) {
          changes.push({ type: "project_primary_tag", from: from === null ? null : snap(old, from), to: to === null ? null : snap(now, to) });
        }
        return changes;
      }
      case "member_added":
      case "member_updated":
      case "member_removed": {
        const v = now ?? old;
        const action = r.action === "member_added" ? "added" : r.action === "member_updated" ? "role_changed" : "removed";
        return [{ type: "member", action, user: this.user(v.user_id), role: v.role ?? null, fromRole: r.action === "member_updated" ? old.role : null }];
      }
      case "subscriber_added":
      case "subscriber_updated":
      case "subscriber_removed": {
        const v = now ?? old;
        const action = r.action === "subscriber_added" ? "added" : r.action === "subscriber_updated" ? "changed" : "removed";
        return [{ type: "subscriber", action, user: this.user(v.user_id), role: v.subscriber_role ?? null }];
      }
      case "dependency_added":
      case "dependency_removed": {
        const v = now ?? old;
        const action = r.action === "dependency_added" ? "added" : "removed";
        // This project waits on the source ("after" it), or the target waits on this one.
        return v.targetProjectId === projectId
          ? [{ type: "project_dependency", action, other: this.project(v.sourceProjectId), direction: "after" }]
          : [{ type: "project_dependency", action, other: this.project(v.targetProjectId), direction: "before" }];
      }
      case "phase_created":
        return [{ type: "phase_added", phase: this.phase(r.entity_id, now.name) }];
      case "phase_deleted":
        return [{ type: "phase_removed", phase: this.phase(r.entity_id, old.name) }];
      case "phase_updated":
        return this.phaseUpdate(r, primary);
      case "phase_dependency_added":
      case "phase_dependency_removed": {
        const v = now ?? old;
        return [
          {
            type: "phase_dependency",
            action: r.action === "phase_dependency_added" ? "added" : "removed",
            phase: this.phase(v.target_phase_id),
            other: this.phase(v.source_phase_id),
          },
        ];
      }
      default:
        return [];
    }
  }

  private projectUpdate(r: LogRow): ActivityChange[] {
    const old = r.old_values;
    const now = r.new_values;
    const changes: ActivityChange[] = [];
    if (old.name !== now.name) changes.push({ type: "project_renamed", from: old.name, to: now.name });
    if (r.description_changed) changes.push({ type: "project_described" });
    if (old.status !== now.status) changes.push({ type: "project_status", from: old.status, to: now.status });
    if (old.startDate !== now.startDate || old.predictedEndDate !== now.predictedEndDate) {
      changes.push({
        type: "project_dates",
        from: { start: old.startDate, end: old.predictedEndDate },
        to: { start: now.startDate, end: now.predictedEndDate },
      });
    }
    if (old.isPinned !== now.isPinned) changes.push({ type: "project_pinned", pinned: now.isPinned === true });
    return changes;
  }

  private phaseUpdate(r: LogRow, primary: boolean): ActivityChange[] {
    const old = r.old_values;
    const now = r.new_values;
    const phase = this.phase(r.entity_id, now.name);
    const keys = new Set(changedKeys(r, PHASE_BOOKKEEPING));
    const changes: ActivityChange[] = [];
    // A snapshot from before phases could be archived has no archived_at (not archived).
    if ((old.archived_at ?? null) !== (now.archived_at ?? null)) {
      changes.push(now.archived_at == null ? { type: "phase_restored", phase } : { type: "phase_archived", phase });
    }
    if (keys.has("name")) changes.push({ type: "phase_renamed", phase, from: old.name, to: now.name });
    if (keys.has("description")) changes.push({ type: "phase_described", phase });
    if (keys.has("start_date") || keys.has("end_date")) {
      const from: ActivityDates = { start: old.start_date, end: old.end_date };
      const to: ActivityDates = { start: now.start_date, end: now.end_date };
      const shift = days(from.start, to.start);
      const shifted = shift !== 0 && (from.end === null ? to.end === null : to.end !== null && days(from.end, to.end) === shift);
      changes.push({ type: shifted ? "phase_moved" : "phase_dated", phase, from, to });
    }
    if (keys.has("unblocked_at") && old.unblocked_at === null && now.unblocked_at !== null) changes.push({ type: "phase_unblocked", phase });
    // Like tasks: renumbering after another phase's drag or removal is noise.
    if (changes.length === 0 && keys.has("order_index") && primary) changes.push({ type: "phase_reordered", phase });
    return changes;
  }

  /** What a batch's primary row was about, for an entry's cause. */
  subjectOf(r: LogRow): ActivityCause["subject"] {
    const v = r.new_values ?? r.old_values ?? {};
    const task = taskOf(r);
    if (task !== null) return { type: "task", ...this.task(task) };
    if (r.entity_type === "phase") return { type: "phase", ...this.phase(r.entity_id, v.name) };
    if (r.entity_type === "phase_dependency") return { type: "phase", ...this.phase(v.target_phase_id) };
    if (r.entity_type === "dependency") return { type: "project", ...this.project(v.targetProjectId) };
    if (r.entity_type === "project") return { type: "project", ...this.project(r.entity_id) };
    return { type: "project", ...this.project(v.project_id) };
  }
}

function days(from: string | null, to: string | null): number {
  if (from === null || to === null) return Number.NaN;
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

function causeKind(r: LogRow): ActivityCause["kind"] {
  if (r.action === "project_moved") return "move";
  if (r.action === "phase_updated" && (r.old_values.start_date !== r.new_values.start_date || r.old_values.end_date !== r.new_values.end_date)) {
    return "shift";
  }
  if (r.action === "task_updated" && r.new_values.parent_id !== null && r.old_values.status === "done" && r.new_values.status !== "done") {
    return "reopen";
  }
  return "change";
}

// ---- Assembling entries ----

class Assembler {
  private drafts = new Map<string, Draft>();

  add(batch: Batch, row: LogRow, subject: Subject, changes: ActivityChange[]): void {
    if (changes.length === 0) return;
    const key = `${batch.id}:${subject.type}:${subject.id}`;
    let draft = this.drafts.get(key);
    if (!draft) {
      draft = {
        key,
        batch,
        subject,
        changes: [],
        firstRowId: row.id,
        createdAt: row.created_at,
        userId: row.user_id,
        undoneBy: row.undone_by_batch,
        viaKey: row.via_key,
      };
      this.drafts.set(key, draft);
    }
    draft.changes.push(...changes);
  }

  /** Newest first: by each entry's first audit row. */
  sorted(): Draft[] {
    return [...this.drafts.values()].sort((a, b) => b.firstRowId - a.firstRowId);
  }
}

/** Whether `row` is the batch's own action as far as this entry is concerned (no cause shown). */
type OwnCheck = (draft: Draft, primary: LogRow) => boolean;

const NO_NAMES: Names = {
  tasks: new Map(),
  phases: new Map(),
  projects: new Map(),
  users: new Map(),
  tags: new Map(),
  taskSnapshots: new Map(),
  phaseSnapshots: new Map(),
};

/**
 * Builds a log page. Every batch the log touches is read once without names, to count and order
 * the entries (the number of changes never depends on names); then the page's batches are read
 * again with their names loaded. Both passes run the same `collect`, so they agree.
 */
async function build(
  db: DB,
  batchIds: string[],
  collect: (out: Assembler, batch: Batch, read: Reader) => void,
  options: ActivityPageOptions,
  own: OwnCheck,
): Promise<ActivityPageDTO> {
  const { before } = options;
  const batches = await loadBatches(db, batchIds);
  const all = new Assembler();
  const unnamed = new Reader(NO_NAMES);
  for (const b of batches) collect(all, b, unnamed);
  const { since, until } = rangeBounds(options);
  const drafts = all.sorted().filter((d) => {
    if (since === null && until === null) return true;
    const at = Date.parse(d.createdAt);
    return (since === null || at >= since) && (until === null || at < until);
  });
  const older = before === undefined ? drafts : drafts.filter((d) => d.firstRowId < before);
  const page = older.slice(0, ACTIVITY_PAGE_SIZE);
  const nextCursor = older.length > page.length ? String(page[page.length - 1]!.firstRowId) : null;

  const undoIds = [...new Set(page.map((d) => d.undoneBy).filter((b): b is string => b !== null))];
  const undos = new Map(
    (
      await db<{ batch_id: string; user_id: number | null; created_at: string }[]>`
        SELECT DISTINCT ON (batch_id) batch_id, user_id, created_at FROM audit_log
        WHERE batch_id = ANY(${undoIds}::text[]) ORDER BY batch_id, id`
    ).map((u) => [u.batch_id, u]),
  );
  const pageBatches = [...new Set(page.map((d) => d.batch))];
  const read = new Reader(await loadNames(db, pageBatches, [...undos.values()].map((u) => u.user_id)));
  const named = new Assembler();
  for (const b of pageBatches) collect(named, b, read);
  const changes = new Map(named.sorted().map((d) => [d.key, d.changes]));

  const entries: ActivityEntryDTO[] = page.map((d) => {
    const undo = d.undoneBy === null ? undefined : undos.get(d.undoneBy);
    const primary = d.batch.primary;
    return {
      id: d.key,
      batchId: d.batch.id,
      createdAt: d.createdAt,
      actor: read.actor(d.userId),
      subject: d.subject.type === "task" ? { type: "task", ...read.task(d.subject.id) } : { type: "project", ...read.project(d.subject.id) },
      changes: changes.get(d.key) ?? d.changes,
      cause: own(d, primary) ? null : { kind: causeKind(primary), subject: read.subjectOf(primary) },
      undone: d.undoneBy === null ? null : { by: read.actor(undo?.user_id ?? null), at: undo?.created_at ?? d.createdAt },
      viaKey: d.viaKey,
    };
  });
  return { entries, total: drafts.length, nextCursor };
}

// ---- Paging and date range ----

/**
 * Which page of a log to read. `before` is the previous page's `nextCursor`. `since` and `until`
 * (for the MCP activity tools) limit the log to entries made in that range: each is
 * an ISO timestamp, or a "YYYY-MM-DD" date read as a whole UTC day (so `until` includes its day).
 * `total` then counts the entries in the range.
 */
export interface ActivityPageOptions {
  before?: number | undefined;
  since?: string | undefined;
  until?: string | undefined;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function rangeBounds({ since, until }: ActivityPageOptions): { since: number | null; until: number | null } {
  const at = (value: string | undefined, endOfDay: boolean): number | null => {
    if (value === undefined) return null;
    if (DATE_ONLY.test(value)) return Date.parse(`${value}T00:00:00Z`) + (endOfDay ? 86_400_000 : 0);
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) throw badRequest("Dates must be YYYY-MM-DD or an ISO date and time");
    return endOfDay ? ms + 1 : ms;
  };
  return { since: at(since, false), until: at(until, true) };
}

// ---- The two logs ----

/** A task's log: its own changes, and one summary line per change to one of its sub-tasks. */
export async function taskActivity(db: DB, user: UserRow, taskId: number, options: ActivityPageOptions = {}): Promise<ActivityPageDTO> {
  return readTransaction(db, async (db) => {
    const task = await getTaskRow(db, taskId);
    await requireProjectRole(db, user, task.project_id, "viewer");
    const batchIds = (
      await db<{ batch_id: string }[]>`
        SELECT DISTINCT batch_id FROM audit_log
        WHERE undoes_batch IS NULL AND (
          (entity_type IN ('task', 'task_tags') AND entity_id = ${taskId})
          OR (entity_type IN ('task_subscriber', 'attachment') AND (COALESCE(new_values, old_values) ->> 'task_id')::int = ${taskId})
          OR (entity_type = 'task' AND ((old_values ->> 'parent_id')::int = ${taskId} OR (new_values ->> 'parent_id')::int = ${taskId}))
          OR (entity_type = 'task' AND ((old_values ->> 'linked_with_id')::int = ${taskId} OR (new_values ->> 'linked_with_id')::int = ${taskId}))
        )`
    ).map((r) => r.batch_id);
    const subject: Subject = { type: "task", id: taskId };
    return build(
      db,
      batchIds,
      (out, batch, read) => {
        for (const row of batch.rows) {
          const primary = row === batch.primary;
          if (taskOf(row) === taskId) {
            out.add(batch, row, subject, read.taskChanges(row, primary));
          } else if (row.entity_type === "task") {
            const action = read.subtaskAction(row, taskId, primary);
            if (action) out.add(batch, row, subject, [{ type: "subtask", action, subtask: read.task(row.entity_id) }]);
            const link = read.memberLink(row, taskId, batch);
            if (link) out.add(batch, row, subject, [link]);
          }
        }
      },
      options,
      (draft, primary) =>
        taskOf(primary) === taskId ||
        // A summary line already names the sub-task that started it, and a link the task it joined.
        draft.changes.every((c) => c.type === "subtask" || c.type === "linked" || c.type === "unlinked"),
    );
  });
}

/**
 * A project's log: the project, its members, subscribers, links and phases (phase rows fold into
 * the project's entry for their batch); with `includeTasks`, each task's own changes too.
 */
export async function projectActivity(
  db: DB,
  user: UserRow,
  projectId: number,
  options: ActivityPageOptions & { includeTasks: boolean },
): Promise<ActivityPageDTO> {
  return readTransaction(db, async (db) => {
    await getProjectRow(db, projectId);
    await requireProjectRole(db, user, projectId, "viewer");
    const batchIds = (
      await db<{ batch_id: string }[]>`
        SELECT DISTINCT batch_id FROM audit_log
        WHERE undoes_batch IS NULL AND (
          (entity_type = 'project' AND entity_id = ${projectId})
          OR (entity_type IN ('phase', 'phase_dependency', 'subscriber', 'project_member', 'project_tags')
              AND ((old_values ->> 'project_id')::int = ${projectId} OR (new_values ->> 'project_id')::int = ${projectId}))
          OR (entity_type = 'dependency'
              AND ((COALESCE(new_values, old_values) ->> 'sourceProjectId')::int = ${projectId}
                   OR (COALESCE(new_values, old_values) ->> 'targetProjectId')::int = ${projectId}))
          OR (${options.includeTasks}::boolean AND entity_type IN ('task', 'task_tags', 'task_subscriber', 'attachment')
              AND ((old_values ->> 'project_id')::int = ${projectId} OR (new_values ->> 'project_id')::int = ${projectId}))
        )`
    ).map((r) => r.batch_id);
    const project: Subject = { type: "project", id: projectId };
    return build(
      db,
      batchIds,
      (out, batch, read) => {
        for (const row of batch.rows) {
          const primary = row === batch.primary;
          if (projectRowBelongsTo(row, projectId)) {
            out.add(batch, row, project, read.projectChanges(row, projectId, batch, primary));
          } else if (options.includeTasks && taskInProject(row, projectId)) {
            out.add(batch, row, { type: "task", id: taskOf(row)! }, read.taskChanges(row, primary));
          }
        }
      },
      options,
      (draft, primary) =>
        draft.subject.type === "project" ? projectRowBelongsTo(primary, projectId) : taskOf(primary) === draft.subject.id,
    );
  });
}
