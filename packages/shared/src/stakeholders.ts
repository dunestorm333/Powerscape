import type { StakeholderRole } from "./types.js";

export interface ProjectStakeholderRow {
  userId: number;
  role: StakeholderRole;
}

export interface TaskStakeholderOverride {
  userId: number;
  role: StakeholderRole | null;
  isExcluded: boolean;
}

export interface ResolvedStakeholder {
  userId: number;
  role: StakeholderRole;
  /** True when the entry comes from the project with no task-level change. */
  inherited: boolean;
}

/**
 * Effective stakeholders = project stakeholders minus excluded rows, plus non-excluded task
 * rows (a task row's role overrides the project role). Spec §4.1.
 */
export function resolveStakeholders(
  project: readonly ProjectStakeholderRow[],
  overrides: readonly TaskStakeholderOverride[],
): ResolvedStakeholder[] {
  const result = new Map<number, ResolvedStakeholder>();
  for (const s of project) result.set(s.userId, { userId: s.userId, role: s.role, inherited: true });
  for (const o of overrides) {
    if (o.isExcluded || o.role === null) result.delete(o.userId);
    else result.set(o.userId, { userId: o.userId, role: o.role, inherited: false });
  }
  return [...result.values()];
}
