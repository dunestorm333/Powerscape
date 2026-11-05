import type { FastifyInstance } from "fastify";
import { REMINDER_JOB_LOCK, withJobLock, type Sql } from "../db/postgres.js";
import { notify } from "./notificationService.js";
import { workspaceNow } from "./workspaceTime.js";

/**
 * The reminder check (Phase 4.5): when a task's reminder time (in the workspace time zone) is
 * reached, its owner gets one `task_reminder` notification. Done tasks, sub-tasks and tasks of
 * paused (on hold), archived and completed projects are skipped. "Once" is the task's
 * `reminder_sent_for`: it records the reminder value that already notified, so the job is
 * idempotent and safe to run as often as it likes, and changing the reminder (anything but
 * setting the same value back) arms it again.
 *
 * With several replicas, a pass runs on one instance at a time: it holds a Postgres advisory lock,
 * and an instance that finds it taken skips that pass.
 */

export const REMINDER_JOB_INTERVAL_MS = 60_000;

export interface ReminderCheckResult {
  /** False when another instance held the lock, so this pass did nothing. */
  ran: boolean;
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
  project_id: number;
  project_name: string;
  is_personal: boolean;
}

export async function runReminderCheck(sql: Sql, now: Date = new Date(), onError?: (err: unknown) => void): Promise<ReminderCheckResult> {
  const pass = await withJobLock(sql, REMINDER_JOB_LOCK, async (tx) => {
    const result: ReminderCheckResult = { ran: true, notified: [], failed: [] };
    const rows = await tx<ReminderRow[]>`
      SELECT t.id, t.owner_id, t.title, t.reminder_at,
             p.id AS project_id, p.name AS project_name, (p.personal_owner_id IS NOT NULL) AS is_personal
      FROM tasks t JOIN projects p ON p.id = t.project_id
      WHERE t.parent_id IS NULL AND t.status <> 'done' AND t.owner_id IS NOT NULL
        AND t.reminder_at IS NOT NULL AND t.reminder_at <= ${workspaceNow(now)}::timestamp
        AND t.reminder_sent_for IS DISTINCT FROM t.reminder_at
        AND p.status NOT IN ('on_hold', 'archived', 'completed')
        AND NOT p.is_backlog
      ORDER BY t.reminder_at, t.id`;
    for (const t of rows) {
      try {
        // A savepoint per task: one failure doesn't undo the others.
        const sent = await tx.begin(async (step) => {
          // Not through the audit log or updated_at: firing isn't a user edit and must not block undo.
          await step`UPDATE tasks SET reminder_sent_for = reminder_at WHERE id = ${t.id}`;
          return notify(
            step,
            [t.owner_id!],
            {
              type: "task_reminder",
              entityType: "task",
              entityId: t.id,
              payload: {
                projectId: t.project_id,
                projectName: t.project_name,
                isPersonal: t.is_personal,
                taskId: t.id,
                taskTitle: t.title,
                reminderAt: t.reminder_at,
              },
            },
            { createdAt: now.toISOString() },
          );
        });
        if (sent > 0) result.notified.push(t.id);
      } catch (err) {
        result.failed.push(t.id);
        safeReport(onError, err);
      }
    }
    return result;
  });
  return pass.ran ? pass.value : { ran: false, notified: [], failed: [] };
}

export interface ReminderJobOptions {
  intervalMs?: number;
  now?: () => Date;
  setInterval?: (fn: () => Promise<void>, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  onError?: (err: unknown) => void;
}

/**
 * Starts the job: one pass now, then every `intervalMs`. A pass still running when the next is
 * due is not overlapped. Returns a function that stops it and resolves once a running pass ends.
 */
export function startReminderJob(sql: Sql, options: ReminderJobOptions = {}): () => Promise<void> {
  const now = options.now ?? (() => new Date());
  const set = options.setInterval ?? ((fn: () => Promise<void>, ms: number) => setInterval(() => void fn(), ms));
  const clear = options.clearInterval ?? ((h: unknown) => clearInterval(h as ReturnType<typeof setInterval>));
  let stopped = false;
  let running: Promise<void> | null = null;
  // Resolves when the pass it started (or the one still running, which it doesn't overlap) ends.
  const tick = (): Promise<void> => {
    if (stopped) return Promise.resolve();
    running ??= runReminderCheck(sql, now(), options.onError)
      .then(
        () => {},
        (err: unknown) => safeReport(options.onError, err),
      )
      .finally(() => {
        running = null;
      });
    return running;
  };
  void tick();
  const handle = set(tick, options.intervalMs ?? REMINDER_JOB_INTERVAL_MS);
  (handle as { unref?: () => void } | null)?.unref?.();
  return async () => {
    stopped = true;
    clear(handle);
    await running;
  };
}

/** Starts the reminder job for a server and stops it when the server closes (before the database does). */
export function attachReminderJob(app: FastifyInstance, sql: Sql, options: ReminderJobOptions = {}): void {
  app.stopOnClose.push(startReminderJob(sql, { onError: (err) => app.log.error({ err }, "Reminder check failed"), ...options }));
}
