import type { FastifyInstance } from "fastify";
import type { DB } from "../db/sqlite.js";
import { notify } from "./notificationService.js";
import { workspaceToday } from "./workspaceTime.js";

/**
 * The daily overdue check (Phase 3.7): tasks whose due date has passed in the workspace time
 * zone notify their owner once. Done tasks, unowned tasks and tasks of paused (on hold),
 * archived and completed projects are skipped. "Once per task" is the notification itself: a
 * task that already has a `task_overdue` notification is never sent another, so the job is
 * idempotent and safe to run as often as it likes.
 */

export const OVERDUE_JOB_INTERVAL_MS = 60 * 60_000;

export interface OverdueCheckResult {
  notified: number[];
  /** Tasks whose notification failed this pass (reported to `onError`); the others were still processed. */
  failed: number[];
}

function safeReport(onError: ((err: unknown) => void) | undefined, err: unknown): void {
  try {
    onError?.(err);
  } catch {
    // Nothing more can be done; the job must keep running.
  }
}

interface OverdueRow {
  id: number;
  owner_id: number | null;
  title: string;
  due_date: string;
  quadrant: string;
  project_id: number;
  project_name: string;
}

export function runOverdueCheck(db: DB, now: Date = new Date(), onError?: (err: unknown) => void): OverdueCheckResult {
  const today = workspaceToday(now);
  const result: OverdueCheckResult = { notified: [], failed: [] };
  const rows = db
    .prepare(
      `SELECT t.id, t.owner_id, t.title, t.due_date, t.eisenhower_quadrant AS quadrant,
              p.id AS project_id, p.name AS project_name
       FROM tasks t JOIN projects p ON p.id = t.project_id
       WHERE t.status <> 'done' AND t.parent_id IS NULL AND t.owner_id IS NOT NULL AND t.due_date < @today
         AND p.status NOT IN ('on_hold', 'archived', 'completed')
         AND NOT EXISTS (SELECT 1 FROM notifications n
                         WHERE n.type = 'task_overdue' AND n.entity_type = 'task' AND n.entity_id = t.id)
       ORDER BY t.id`,
    )
    .all({ today }) as OverdueRow[];
  for (const t of rows) {
    try {
      const sent = db.transaction(() =>
        notify(
          db,
          [t.owner_id!],
          {
            type: "task_overdue",
            entityType: "task",
            entityId: t.id,
            payload: {
              projectId: t.project_id,
              projectName: t.project_name,
              taskId: t.id,
              taskTitle: t.title,
              quadrant: t.quadrant,
              dueDate: t.due_date,
            },
          },
          { createdAt: now.toISOString() },
        ),
      )();
      if (sent > 0) result.notified.push(t.id);
    } catch (err) {
      result.failed.push(t.id);
      safeReport(onError, err);
    }
  }
  return result;
}

export interface OverdueJobOptions {
  intervalMs?: number;
  now?: () => Date;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  onError?: (err: unknown) => void;
}

/** Starts the job: one pass now, then every `intervalMs`. Returns a function that stops it. */
export function startOverdueJob(db: DB, options: OverdueJobOptions = {}): () => void {
  const now = options.now ?? (() => new Date());
  const set = options.setInterval ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  const clear = options.clearInterval ?? ((h: unknown) => clearInterval(h as ReturnType<typeof setInterval>));
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    try {
      runOverdueCheck(db, now(), options.onError);
    } catch (err) {
      safeReport(options.onError, err);
    }
  };
  tick();
  const handle = set(tick, options.intervalMs ?? OVERDUE_JOB_INTERVAL_MS);
  (handle as { unref?: () => void } | null)?.unref?.();
  return () => {
    stopped = true;
    clear(handle);
  };
}

/** Starts the overdue job for a server and stops it when the server closes (before the database does). */
export function attachOverdueJob(app: FastifyInstance, db: DB, options: OverdueJobOptions = {}): void {
  app.stopOnClose.push(startOverdueJob(db, { onError: (err) => app.log.error({ err }, "Overdue check failed"), ...options }));
}
