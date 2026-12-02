import type { LinkCandidateDTO, SubtaskPreview, SubtasksConflictDetails } from "@powerscape/shared";
import { ApiError } from "../api/client";

/** The counts of a 409 "SUBTASKS_CONFLICT" (both tasks have sub-tasks and no mode was chosen); null for any other error. */
export function subtasksConflict(err: unknown): SubtasksConflictDetails | null {
  if (!(err instanceof ApiError) || err.status !== 409 || err.code !== "SUBTASKS_CONFLICT") return null;
  const d = err.details as Partial<SubtasksConflictDetails> | undefined;
  const list = (v: unknown): SubtaskPreview[] =>
    Array.isArray(v) ? v.map((x: Partial<SubtaskPreview>) => ({ title: String(x?.title ?? ""), status: x?.status ?? "todo" })) : [];
  const subtasks = list(d?.subtasks);
  const targetSubtasks = list(d?.targetSubtasks);
  return {
    subtaskCount: Number(d?.subtaskCount ?? subtasks.length),
    targetSubtaskCount: Number(d?.targetSubtaskCount ?? targetSubtasks.length),
    subtasks,
    targetSubtasks,
  };
}

/** "3 sub-tasks", "1 sub-task", "No sub-tasks". */
export function subtaskCountLabel(n: number): string {
  return n === 0 ? "No sub-tasks" : n === 1 ? "1 sub-task" : `${n} sub-tasks`;
}

/** One line under a candidate's title: phase, owner and sub-task count (the backlog and Personal Board have no phase worth naming). */
export function candidateMeta(c: Pick<LinkCandidateDTO, "phaseName" | "ownerName" | "subtaskCount">): string {
  return [c.phaseName, c.ownerName ?? "Unassigned", subtaskCountLabel(c.subtaskCount)].filter((x) => x !== "").join(" · ");
}

/**
 * The sub-task lists after linking, with the statuses each task ends up with. The target (the
 * destination) has every sub-task open; this task keeps the statuses of its own and receives the
 * target's as open copies. Overwrite leaves both with this task's list (open on the target).
 */
export function previewResult(
  mode: "merge" | "overwrite",
  subtasks: SubtaskPreview[],
  targetSubtasks: SubtaskPreview[],
): { task: SubtaskPreview[]; target: SubtaskPreview[] } {
  const open = (l: SubtaskPreview[]): SubtaskPreview[] => l.map((s) => ({ ...s, status: "todo" }));
  if (mode === "overwrite") return { task: [...subtasks], target: open(subtasks) };
  return { task: [...subtasks, ...open(targetSubtasks)], target: open([...subtasks, ...targetSubtasks]) };
}
