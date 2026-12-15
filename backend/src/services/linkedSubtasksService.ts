import { randomUUID } from "node:crypto";
import { linkCandidatesQuerySchema, taskLinkSchema, type LinkCandidateDTO, type TaskDTO } from "@powerscape/shared";
import { transaction, readTransaction, type DB } from "../db/postgres.js";
import { badRequest, conflict } from "../errors.js";
import { requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite } from "./phaseSchedule.js";
import { getTaskRow, taskDTO, type TaskRow } from "./phaseService.js";
import { auditTaskSubscribersRemoved } from "./subscriberService.js";
import { leaveLinked, linkGroup, linkedPartners, saveTask } from "./taskCore.js";
import { insertCopy, reopenDoneParent, type TaskResultDTO } from "./taskService.js";

/** The result of linking or unlinking: the task acted on, the other cards whose link changed, and the usual schedule fields. */
export interface LinkResultDTO extends TaskResultDTO {
  partners: TaskDTO[];
}

const children = (db: DB, parentId: number) =>
  db<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${parentId} ORDER BY order_index, id`;

/** Writes `patch` over the task's current row, skipping a write that changes nothing. */
async function patchTask(db: DB, userId: number, batchId: string, id: number, patch: Partial<TaskRow>): Promise<void> {
  const row = await getTaskRow(db, id);
  if ((Object.keys(patch) as (keyof TaskRow)[]).every((k) => patch[k] === row[k])) return;
  await saveTask(db, userId, batchId, row, patch);
}

/** Deletes a sub-task (and its subscriber overrides), audited so undo restores it. */
async function deleteSub(db: DB, userId: number, batchId: string, row: TaskRow): Promise<void> {
  await auditTaskSubscribersRemoved(db, userId, batchId, row);
  await db`DELETE FROM tasks WHERE id = ${row.id}`;
  await writeAudit(db, userId, batchId, "task_deleted", "task", row.id, row, null);
}

/** One side of a link: the cards already sharing a list (root first; one card when it isn't linked) and that list's heads. */
interface Side {
  cards: TaskRow[];
  heads: TaskRow[];
}

async function sideOf(db: DB, task: TaskRow): Promise<Side> {
  const group = await linkGroup(db, task);
  const cards = group.length > 0 ? group : [task];
  return { cards, heads: await children(db, cards[0]!.id) };
}

/** The sub-task of `card` for the entry headed by `head`: the head itself on the root, its mirror elsewhere. */
async function entryOn(db: DB, head: TaskRow, card: TaskRow): Promise<TaskRow | undefined> {
  if (head.parent_id === card.id) return head;
  const [row] = await db<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${card.id} AND twin_id = ${head.id}`;
  return row;
}

/**
 * Links two top-level tasks of one board so they share a sub-task list while staying separate
 * cards. Links form groups around one root task, which can be linked to any number of tasks; a
 * task linked to a root can't be linked to anything else. So either task may be unlinked, or one
 * of them the root of a group (the other one then joins it); two groups never merge. Two unlinked
 * tasks make this task the root.
 *
 * `mode` matters only when both lists already have sub-tasks: without it that is a 409 with code
 * SUBTASKS_CONFLICT. "merge" gives every card the list "this side's sub-tasks, then the
 * target's"; "overwrite" deletes the target side's list (on every card that shares it) and gives
 * those cards copies of this side's. When only one side has sub-tasks the other gets copies of
 * them. New copies start at To do (each task ticks its own status), and a merge reopens the
 * target's own sub-tasks. One audit batch, so one undo reverts it.
 */
export async function linkSubtasks(db: DB, user: UserRow, taskId: number, input: unknown): Promise<LinkResultDTO> {
  const data = taskLinkSchema.parse(input ?? {});
  return transaction(db, async (tx) => {
    const task = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, task.project_id, "editor");
    if (task.parent_id !== null) throw badRequest("Sub-tasks can't be linked; link their parent task instead");
    if (data.targetId === taskId) throw badRequest("A task can't be linked to itself");
    const target = await getTaskRow(tx, data.targetId);
    if (target.project_id !== task.project_id) throw badRequest("Tasks can only be linked within the same board");
    if (target.parent_id !== null) throw badRequest("Sub-tasks can't be linked; link their parent task instead");
    if (task.linked_with_id !== null) {
      const root = await getTaskRow(tx, task.linked_with_id);
      if (root.id === target.id) throw badRequest("These tasks are already linked");
      throw badRequest(`This task is linked to “${root.title}”: only “${root.title}” can be linked to more tasks`);
    }
    if (target.linked_with_id !== null) {
      const root = await getTaskRow(tx, target.linked_with_id);
      if (root.id === task.id) throw badRequest("These tasks are already linked");
      throw badRequest(`That task is linked to “${root.title}”: link to “${root.title}” instead`);
    }

    const a = await sideOf(tx, task);
    const b = await sideOf(tx, target);
    if (a.cards.length > 1 && b.cards.length > 1) throw badRequest("Both tasks already have linked tasks; unlink one of them first");
    if (a.heads.length > 0 && b.heads.length > 0 && data.mode === undefined) {
      const mine = await children(tx, task.id);
      const theirs = await children(tx, target.id);
      throw conflict(
        "Both tasks have sub-tasks: choose merge or overwrite",
        {
          subtaskCount: mine.length,
          targetSubtaskCount: theirs.length,
          subtasks: mine.map((t) => ({ title: t.title, status: t.status })),
          targetSubtasks: theirs.map((t) => ({ title: t.title, status: t.status })),
          targetSharedWith: b.cards.filter((c) => c.id !== target.id).map((c) => c.title),
        },
        "SUBTASKS_CONFLICT",
      );
    }

    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, task.project_id);
    const root = a.cards.length > 1 ? a.cards[0]! : b.cards.length > 1 ? b.cards[0]! : task;
    const cards = [...a.cards, ...b.cards];
    const merge = a.heads.length > 0 && b.heads.length > 0 && data.mode !== "overwrite";
    // Overwrite: the target side's list goes from every card that shares it.
    if (a.heads.length > 0 && b.heads.length > 0 && data.mode === "overwrite") {
      for (const card of b.cards) for (const sub of await children(tx, card.id)) await deleteSub(tx, user.id, batchId, sub);
    }
    const entries = [
      ...a.heads.map((head) => ({ head, side: a, other: b })),
      ...(merge || a.heads.length === 0 ? b.heads.map((head) => ({ head, side: b, other: a })) : []),
    ];

    const gained = new Set<number>(); // cards that received new To do sub-tasks
    for (const [i, { head, side, other }] of entries.entries()) {
      const subs: TaskRow[] = [];
      for (const card of side.cards) {
        const sub = await entryOn(tx, head, card);
        if (sub) subs.push(sub);
      }
      for (const card of other.cards) {
        subs.push(
          await insertCopy(tx, user.id, batchId, head, { parent_id: card.id, project_id: card.project_id, phase_id: card.phase_id, order_index: i }),
        );
        gained.add(card.id);
      }
      // The root's copy heads the entry; every other card's points at it.
      const newHead = subs.find((s) => s.parent_id === root.id)!;
      for (const sub of subs) {
        const patch: Partial<TaskRow> = { order_index: i, twin_id: sub.id === newHead.id ? null : newHead.id };
        // A merge reopens the target's own sub-tasks: all of them are open there afterwards.
        if (merge && side === b && sub.parent_id === target.id && sub.status !== "todo") {
          Object.assign(patch, { status: "todo", completed_at: null });
          gained.add(target.id);
        }
        await patchTask(tx, user.id, batchId, sub.id, patch);
      }
    }
    for (const card of cards) await patchTask(tx, user.id, batchId, card.id, { linked_with_id: card.id === root.id ? null : root.id });
    // A Done task that received open sub-tasks falls back to Review.
    for (const id of gained) await reopenDoneParent(tx, user.id, batchId, id);
    const result = await completePhaseWrite(w, { touched: cards.map((c) => c.phase_id) });
    const partners = await Promise.all(cards.filter((c) => c.id !== task.id).map((c) => taskDTO(tx, c.id)));
    return { task: await taskDTO(tx, task.id), partners, ...result, batchId };
  });
}

/**
 * Takes a task out of its link group: each card that leaves keeps its own copy of the sub-task
 * list, with its own statuses. A linked task leaves alone; unlinking the root dissolves the whole
 * group. One undoable batch.
 */
export async function unlinkSubtasks(db: DB, user: UserRow, taskId: number): Promise<LinkResultDTO> {
  return transaction(db, async (tx) => {
    const task = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, task.project_id, "editor");
    const others = task.parent_id === null ? await linkedPartners(tx, task) : [];
    if (others.length === 0) throw badRequest("This task has no linked sub-tasks");
    // A member leaving changes only its root; the root leaving changes everyone.
    const affected = task.linked_with_id !== null ? others.filter((o) => o.id === task.linked_with_id) : others;
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, task.project_id);
    const touched = await leaveLinked(tx, user.id, batchId, task);
    const result = await completePhaseWrite(w, { touched });
    const partners = await Promise.all(affected.map((o) => taskDTO(tx, o.id)));
    return { task: await taskDTO(tx, taskId), partners, ...result, batchId };
  });
}

/**
 * The tasks `taskId` could be linked to: other top-level tasks of the same board (project,
 * personal board or backlog) that aren't linked to a root, optionally filtered by a title search
 * `q`, in board order. Roots of other groups are offered too, unless this task is a root itself
 * (two groups never merge). A task linked to a root can't link anywhere: it gets none. Capped at 100.
 */
export async function linkCandidates(db: DB, user: UserRow, taskId: number, query: unknown): Promise<LinkCandidateDTO[]> {
  const { q } = linkCandidatesQuerySchema.parse(query ?? {});
  const like = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null;
  return readTransaction(db, async (db) => {
    const task = await getTaskRow(db, taskId);
    await requireProjectRole(db, user, task.project_id, "editor");
    if (task.parent_id !== null) throw badRequest("Sub-tasks can't be linked; link their parent task instead");
    if (task.linked_with_id !== null) return [];
    const isRoot = (await linkedPartners(db, task)).length > 0;
    const rows = await db<{ id: number; title: string; phase_id: number; phase_name: string; owner_id: number | null; owner_name: string | null; subtask_count: number; linked_count: number }[]>`
      SELECT t.id, t.title, t.phase_id, ph.name AS phase_name, t.owner_id, u.display_name AS owner_name,
             (SELECT COUNT(*) FROM tasks c WHERE c.parent_id = t.id)::int AS subtask_count,
             (SELECT COUNT(*) FROM tasks m WHERE m.linked_with_id = t.id AND m.parent_id IS NULL)::int AS linked_count
      FROM tasks t
      JOIN project_phases ph ON ph.id = t.phase_id
      LEFT JOIN users u ON u.id = t.owner_id
      WHERE t.project_id = ${task.project_id} AND t.archived_at IS NULL AND t.parent_id IS NULL AND t.id <> ${task.id}
        AND t.linked_with_id IS NULL
        AND (NOT ${isRoot}::boolean OR NOT EXISTS (SELECT 1 FROM tasks m WHERE m.linked_with_id = t.id))
        AND (${like}::text IS NULL OR t.title ILIKE ${like}::text)
      ORDER BY ph.order_index, t.order_index, t.id
      LIMIT 100`;
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      phaseId: r.phase_id,
      phaseName: r.phase_name,
      ownerId: r.owner_id,
      ownerName: r.owner_name,
      subtaskCount: r.subtask_count,
      linkedCount: r.linked_count,
    }));
  });
}
