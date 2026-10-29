/*
 * Stakeholder lists for the inspector and the task sheet (PROJECT_PLAN.md §2.5, §4.1): who can
 * be added, and a task's rows with where each comes from (inherited from the project, set on
 * the task, or an inherited one excluded from it).
 */
import type {
  EffectiveStakeholderDTO,
  StakeholderDTO,
  StakeholderRole,
  TaskStakeholderDTO,
  UserDTO,
} from "@powerscape/shared";

export const STAKEHOLDER_ROLES: readonly StakeholderRole[] = ["reviewer", "approver", "notify", "cc"];

export const STAKEHOLDER_ROLE_LABEL: Record<StakeholderRole, string> = {
  reviewer: "Reviewer",
  approver: "Approver",
  notify: "Notify",
  cc: "CC",
};

export interface PersonOption {
  id: number;
  name: string;
}

const byName = (a: PersonOption, b: PersonOption) => a.name.localeCompare(b.name) || a.id - b.id;

/**
 * Who can be added as a project stakeholder: active users who aren't one yet and aren't the
 * project owner (the owner can't also be a stakeholder).
 */
export function projectStakeholderCandidates(
  users: readonly Pick<UserDTO, "id" | "displayName" | "isActive">[],
  stakeholders: readonly Pick<StakeholderDTO, "userId">[],
  ownerId: number,
): PersonOption[] {
  const taken = new Set(stakeholders.map((s) => s.userId));
  return users
    .filter((u) => u.isActive && u.id !== ownerId && !taken.has(u.id))
    .map((u) => ({ id: u.id, name: u.displayName }))
    .sort(byName);
}

export type TaskStakeholderSource = "inherited" | "task" | "excluded";

export interface TaskStakeholderRow {
  userId: number;
  name: string;
  /** The effective role; for an excluded row, the project role it would inherit. */
  role: StakeholderRole;
  source: TaskStakeholderSource;
  /** The project role, when the user is a project stakeholder (so "task" rows can show what they override). */
  projectRole: StakeholderRole | null;
}

/**
 * A task's stakeholder rows: the effective ones (inherited or task-level) and, after them,
 * inherited project stakeholders excluded from this task, so they can be included again.
 */
export function taskStakeholderRows(
  effective: readonly EffectiveStakeholderDTO[],
  overrides: readonly Pick<TaskStakeholderDTO, "userId" | "isExcluded">[],
  projectStakeholders: readonly Pick<StakeholderDTO, "userId" | "role" | "displayName">[],
): TaskStakeholderRow[] {
  const project = new Map(projectStakeholders.map((s) => [s.userId, s]));
  const rows: TaskStakeholderRow[] = effective.map((e) => ({
    userId: e.userId,
    name: e.displayName,
    role: e.role,
    source: e.inherited ? "inherited" : "task",
    projectRole: project.get(e.userId)?.role ?? null,
  }));
  rows.sort((a, b) => a.name.localeCompare(b.name) || a.userId - b.userId);
  const excluded = overrides
    .filter((o) => o.isExcluded && project.has(o.userId))
    .map((o) => {
      const s = project.get(o.userId)!;
      return { userId: o.userId, name: s.displayName, role: s.role, source: "excluded" as const, projectRole: s.role };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.userId - b.userId);
  return [...rows, ...excluded];
}

/**
 * Who can be added to one task: project members and stakeholders (a task override grants no
 * access, so they must already see the project) without a row on this task yet, minus the
 * project owner.
 */
export function taskStakeholderCandidates(
  people: readonly PersonOption[],
  rows: readonly Pick<TaskStakeholderRow, "userId">[],
  ownerId: number,
): PersonOption[] {
  const taken = new Set(rows.map((r) => r.userId));
  return people.filter((p) => p.id !== ownerId && !taken.has(p.id)).sort(byName);
}
