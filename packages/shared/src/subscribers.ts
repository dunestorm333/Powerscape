import type { SubscriberRole } from "./types.js";

export interface ProjectSubscriberRow {
  userId: number;
  role: SubscriberRole;
}

export interface TaskSubscriberOverride {
  userId: number;
  role: SubscriberRole | null;
  isExcluded: boolean;
}

export interface ResolvedSubscriber {
  userId: number;
  role: SubscriberRole;
  /** True when the entry comes from the project with no task-level change. */
  inherited: boolean;
}

/**
 * Effective subscribers = project subscribers minus excluded rows, plus non-excluded task
 * rows (a task row's role overrides the project role). Spec §4.1.
 */
export function resolveSubscribers(
  project: readonly ProjectSubscriberRow[],
  overrides: readonly TaskSubscriberOverride[],
): ResolvedSubscriber[] {
  const result = new Map<number, ResolvedSubscriber>();
  for (const s of project) result.set(s.userId, { userId: s.userId, role: s.role, inherited: true });
  for (const o of overrides) {
    if (o.isExcluded || o.role === null) result.delete(o.userId);
    else result.set(o.userId, { userId: o.userId, role: o.role, inherited: false });
  }
  return [...result.values()];
}
