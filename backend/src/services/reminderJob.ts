import type { FastifyInstance } from "fastify";
import type { DB } from "../db/sqlite.js";
import { notify } from "./notificationService.js";
import { workspaceNow } from "./workspaceTime.js";

/**
 * The reminder check (Phase 4.5): when a task's reminder time (in the workspace time zone) is
 * reached, its owner gets one `task_reminder` notification. Done tasks, sub-tasks and tasks of
 * paused (on hold), archived and completed projects are skipped. "Once" is the task's
 * `reminder_sent_for`: it records the reminder value that already notified, so the job is
 * idempotent and safe to run as often as it likes, and changing the reminder (anything but
 * setting the same value back) arms it again.
 */

export const REMINDER_JOB_INTERVAL_MS = 60_000;

export interface ReminderCheckResult {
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

interface ReminderRow {
  id: number;
  owner_id: number | null;
  title: string;
  reminder_at: string;
  quadrant: string;
  project_id: number;
  project_name: string;
  is_personal: number;
}

export function runReminderCheck(db: DB, now: Date = new Date(), onError?: (err: unknown) => void): ReminderCheckResult {
  const result: ReminderCheckResult = { notified: [], failed: [] };
  const rows = db
    .prepare(
      `SELECT t.id, t.owner_id, t.title, t.reminder_at, t.eisenhower_quadrant AS quadrant,
              p.id AS project_id, p.name AS project_name, (p.personal_owner_id IS NOT NULL) AS is_personal
       FROM tasks t JOIN projects p ON p.id = t.project_id
       WHERE t.parent_id IS NULL AND t.status <> 'done' AND t.owner_id IS NOT NULL
         AND t.reminder_at IS NOT NULL AND t.reminder_at <= @now
         AND t.reminder_sent_for IS NOT t.reminder_at
         AND p.status NOT IN ('on_hold', 'archived', 'completed')
       ORDER BY t.reminder_at, t.id`,
    )
    .all({ now: workspaceNow(now) }) as ReminderRow[];
  for (const t of rows) {
    try {
      const sent = db.transaction(() => {
        // Not through the audit log or updated_at: firing isn't a user edit and must not block undo.
        db.prepare("UPDATE tasks SET reminder_sent_for = reminder_at WHERE id = ?").run(t.id);
        return notify(
          db,
          [t.owner_id!],
          {
            type: "task_reminder",
            entityType: "task",
            entityId: t.id,
            payload: {
              projectId: t.project_id,
              projectName: t.project_name,
              isPersonal: t.is_personal === 1,
              taskId: t.id,
              taskTitle: t.title,
              quadrant: t.quadrant,
              reminderAt: t.reminder_at,
            },
          },
          { createdAt: now.toISOString() },
        );
      })();
      if (sent > 0) result.notified.push(t.id);
    } catch (err) {
      result.failed.push(t.id);
      safeReport(onError, err);
    }
  }
  return result;
}

export interface ReminderJobOptions {
  intervalMs?: number;
  now?: () => Date;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  onError?: (err: unknown) => void;
}

/** Starts the job: one pass now, then every `intervalMs`. Returns a function that stops it. */
export function startReminderJob(db: DB, options: ReminderJobOptions = {}): () => void {
  const now = options.now ?? (() => new Date());
  const set = options.setInterval ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  const clear = options.clearInterval ?? ((h: unknown) => clearInterval(h as ReturnType<typeof setInterval>));
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    try {
      runReminderCheck(db, now(), options.onError);
    } catch (err) {
      safeReport(options.onError, err);
    }
  };
  tick();
  const handle = set(tick, options.intervalMs ?? REMINDER_JOB_INTERVAL_MS);
  (handle as { unref?: () => void } | null)?.unref?.();
  return () => {
    stopped = true;
    clear(handle);
  };
}

/** Starts the reminder job for a server and stops it when the server closes (before the database does). */
export function attachReminderJob(app: FastifyInstance, db: DB, options: ReminderJobOptions = {}): void {
  app.stopOnClose.push(startReminderJob(db, { onError: (err) => app.log.error({ err }, "Reminder check failed"), ...options }));
}
