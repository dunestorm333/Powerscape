import type { FastifyInstance } from "fastify";
import { REMINDER_JOB_LOCK, transaction, withJobLock, type DB, type Sql } from "../db/postgres.js";
import { notify } from "./notificationService.js";
import { personalZone, workspaceNow } from "./workspaceTime.js";

/**
 * The reminder check: three notifications for a task with a reminder (in its workspace's time
 * zone; a My board task in the zone of its owner's current workspace), each to its owner and its effective subscribers, each switchable in a user's settings:
 *
 * - `task_due_soon`: the user's "almost due" lead (default 24 h) before the reminder;
 * - `task_reminder` ("due"): when the reminder time is reached;
 * - `task_overdue`: the user's overdue delay (default 24 h) after the reminder, if still not done.
 *
 * Each goes out in the app and by email as the user's In-app and Email switches for that row say
 *; emails leave once the pass's transaction commits (see `notify`).
 *
 * Done tasks, sub-tasks and tasks of archived and completed projects are
 * skipped, and so are unowned tasks. "Once" is stored: `reminder_sent_for` on the task for the due
 * notification, and a `task_alerts_sent` row per task, user and kind for the other two. They
 * record the reminder value that already notified, so a pass is idempotent and safe to run as
 * often as it likes, and changing the reminder arms all three again.
 *
 * The same pass sends `phase_overdue` ("Phase escalation"): a phase whose end date is before
 * today (the calendar date in its workspace's zone) with at least one open task notifies its project's owner (the
 * project manager) once, following the owner's overdue switch. Subscribers are not told. Blocked
 * phases are included; empty and all-done phases, undated phases (personal board, backlog) and
 * phases of archived and completed projects are not. "Once" is `overdue_notified_for` on
 * the phase: set to the end date it notified for, and cleared again by a later pass once the end
 * date is no longer past (the phase or its project was extended), so passing it again re-notifies.
 *
 * With several replicas, a pass runs on one instance at a time: it holds a Postgres advisory lock,
 * and an instance that finds it taken skips that pass.
 */

export const REMINDER_JOB_INTERVAL_MS = 60_000;

export interface ReminderCheckResult {
  /** False when another instance held the lock, so this pass did nothing. */
  ran: boolean;
  /** Tasks whose due notification was sent this pass. */
  notified: number[];
  /** Tasks for which an almost-due notification was sent this pass. */
  dueSoon: number[];
  /** Tasks for which an overdue notification was sent this pass. */
  overdue: number[];
  /** Phases whose project owner was sent `phase_overdue` this pass. */
  phaseOverdue: number[];
  /** Tasks whose notification failed this pass (reported to `onError`); the others were still processed. */
  failed: number[];
  /** Phases whose overdue notification failed this pass (reported to `onError`). */
  failedPhases: number[];
}

const EMPTY: ReminderCheckResult = { ran: false, notified: [], dueSoon: [], overdue: [], phaseOverdue: [], failed: [], failedPhases: [] };

function safeReport(onError: ((err: unknown) => void) | undefined, err: unknown): void {
  try {
    onError?.(err);
  } catch {
    // Nothing more can be done; the job must keep running.
  }
}

type Stage = "due_soon" | "due" | "overdue";

const STAGE_TYPE = { due_soon: "task_due_soon", due: "task_reminder", overdue: "task_overdue" } as const;

interface DueRow {
  id: number;
  user_ids: number[];
  title: string;
  reminder_at: string;
  project_id: number;
  project_name: string;
  is_personal: boolean;
  workspace_id: number | null;
}

/**
 * "Now" in every zone a project can be in, as parallel arrays for `unnest`: each workspace's zone
 * and the zone My board falls back to. `fallback` is that zone.
 */
interface ZoneClock {
  zones: string[];
  nows: string[];
  fallback: string;
}

async function zoneClock(tx: DB, now: Date): Promise<ZoneClock> {
  const fallback = await personalZone(tx, null);
  const names = new Set((await tx<{ time_zone: string }[]>`SELECT DISTINCT time_zone FROM workspaces`).map((r) => r.time_zone));
  names.add(fallback);
  const zones = [...names];
  return { zones, nows: zones.map((z) => workspaceNow(z, now)), fallback };
}

/** Joins `z` (zone, local_now) to the project `p`: its workspace's zone, or for My board its owner's current one. */
function projectClock(tx: DB, clock: ZoneClock) {
  return tx`
    LEFT JOIN workspaces pw ON pw.id = p.workspace_id
    LEFT JOIN users po ON po.id = p.personal_owner_id
    LEFT JOIN workspaces cw ON cw.id = po.current_workspace_id
    JOIN unnest(${clock.zones}::text[], ${clock.nows}::text[]) AS z(zone, local_now)
      ON z.zone = COALESCE(pw.time_zone, cw.time_zone, ${clock.fallback}::text)`;
}

/**
 * The open, reminded tasks a stage applies to, with the users to tell: owner and subscribers.
 * Their In-app and Email switches are applied by `notify`, one channel at a time, so a
 * user is listed whatever their switches say; the stage is marked as done for them either way.
 */
function dueRows(tx: DB, stage: Stage, clock: ZoneClock): Promise<DueRow[]> {
  const timing =
    stage === "due"
      ? tx`t.reminder_at <= z.local_now::timestamp AND t.reminder_sent_for IS DISTINCT FROM t.reminder_at`
      : stage === "due_soon"
        ? tx`t.reminder_at > z.local_now::timestamp
             AND t.reminder_at - make_interval(hours => COALESCE((u.notification_settings ->> 'dueSoonHours')::int, (ws.notification_template ->> 'dueSoonHours')::int, 24)) <= z.local_now::timestamp
             AND NOT EXISTS (SELECT 1 FROM task_alerts_sent a
                             WHERE a.task_id = t.id AND a.user_id = u.id AND a.kind = 'due_soon' AND a.reminder_at = t.reminder_at)`
        : tx`t.reminder_at + make_interval(hours => COALESCE((u.notification_settings ->> 'overdueAfterHours')::int, (ws.notification_template ->> 'overdueAfterHours')::int, 24)) <= z.local_now::timestamp
             AND NOT EXISTS (SELECT 1 FROM task_alerts_sent a
                             WHERE a.task_id = t.id AND a.user_id = u.id AND a.kind = 'overdue' AND a.reminder_at = t.reminder_at)`;
  return tx<DueRow[]>`
    SELECT t.id, t.title, t.reminder_at, p.id AS project_id, p.name AS project_name,
           (p.personal_owner_id IS NOT NULL) AS is_personal, p.workspace_id,
           array_agg(DISTINCT u.id ORDER BY u.id) AS user_ids
    FROM tasks t
    JOIN projects p ON p.id = t.project_id
    ${projectClock(tx, clock)}
    JOIN LATERAL (
      SELECT t.owner_id AS user_id
      UNION
      SELECT s.user_id FROM subscribers s
      WHERE s.project_id = t.project_id
        AND NOT EXISTS (SELECT 1 FROM task_subscribers x WHERE x.task_id = t.id AND x.user_id = s.user_id AND x.is_excluded)
      UNION
      SELECT x.user_id FROM task_subscribers x WHERE x.task_id = t.id AND NOT x.is_excluded
    ) r ON true
    JOIN users u ON u.id = r.user_id AND u.is_active
    LEFT JOIN workspace_settings ws ON true
    WHERE t.parent_id IS NULL AND t.archived_at IS NULL AND t.status <> 'done' AND t.owner_id IS NOT NULL AND t.reminder_at IS NOT NULL
      AND ${timing}
      AND p.status NOT IN ('archived', 'completed')
      AND NOT p.is_backlog AND NOT p.is_team_board
    GROUP BY t.id, p.id
    ORDER BY t.reminder_at, t.id`;
}

interface OverduePhaseRow {
  id: number;
  name: string;
  end_date: string;
  project_id: number;
  project_name: string;
  owner_id: number;
  workspace_id: number | null;
}

/** `phase_overdue` for the project owner, once per overdue episode (see the comment at the top). */
async function notifyOverduePhases(tx: DB, now: Date, clock: ZoneClock, result: ReminderCheckResult, onError?: (err: unknown) => void): Promise<void> {
  // "Today" is the calendar date in each project's workspace zone. An end date that is no longer
  // past ends the episode: the next time it passes notifies again.
  await tx`
    UPDATE project_phases SET overdue_notified_for = NULL
    WHERE overdue_notified_for IS NOT NULL AND (end_date IS NULL OR id IN (
      SELECT ph.id FROM project_phases ph JOIN projects p ON p.id = ph.project_id
      ${projectClock(tx, clock)}
      WHERE ph.end_date >= (z.local_now::timestamp)::date))`;
  const phases = await tx<OverduePhaseRow[]>`
    SELECT ph.id, ph.name, ph.end_date, p.id AS project_id, p.name AS project_name, p.owner_id, p.workspace_id
    FROM project_phases ph
    JOIN projects p ON p.id = ph.project_id
    ${projectClock(tx, clock)}
    WHERE ph.end_date IS NOT NULL AND ph.end_date < (z.local_now::timestamp)::date
      AND ph.overdue_notified_for IS NULL
      AND p.status NOT IN ('archived', 'completed')
      AND NOT p.is_backlog AND NOT p.is_team_board AND p.personal_owner_id IS NULL
      -- An open task (or sub-task), the same tasks the phase's progress counts.
      AND EXISTS (SELECT 1 FROM tasks t WHERE t.phase_id = ph.id AND t.archived_at IS NULL AND t.status <> 'done')
    ORDER BY ph.end_date, ph.id`;
  for (const ph of phases) {
    try {
      // A savepoint per phase. The marker is set even when the owner's switch is off, so turning
      // it on later doesn't replay episodes that are already under way.
      const count = await transaction(tx, async (step) => {
        await step`UPDATE project_phases SET overdue_notified_for = end_date WHERE id = ${ph.id}`;
        return notify(
          step,
          [ph.owner_id],
          {
            type: "phase_overdue",
            entityType: "phase",
            entityId: ph.id,
            payload: {
              projectId: ph.project_id,
              projectName: ph.project_name,
              phaseId: ph.id,
              phaseName: ph.name,
              endDate: ph.end_date,
            },
            workspaceId: ph.workspace_id,
          },
          { createdAt: now.toISOString() },
        );
      });
      if (count > 0) result.phaseOverdue.push(ph.id);
    } catch (err) {
      result.failedPhases.push(ph.id);
      safeReport(onError, err);
    }
  }
}

export async function runReminderCheck(sql: Sql, now: Date = new Date(), onError?: (err: unknown) => void): Promise<ReminderCheckResult> {
  const pass = await withJobLock(sql, REMINDER_JOB_LOCK, async (tx) => {
    const result: ReminderCheckResult = { ran: true, notified: [], dueSoon: [], overdue: [], phaseOverdue: [], failed: [], failedPhases: [] };
    const clock = await zoneClock(tx, now);
    const sent: Record<Stage, number[]> = { due_soon: result.dueSoon, due: result.notified, overdue: result.overdue };
    for (const stage of ["due_soon", "due", "overdue"] as const) {
      for (const t of await dueRows(tx, stage, clock)) {
        try {
          // A savepoint per task: one failure doesn't undo the others.
          const count = await transaction(tx, async (step) => {
            if (stage === "due") {
              // Not through the audit log or updated_at: firing isn't a user edit and must not block undo.
              await step`UPDATE tasks SET reminder_sent_for = reminder_at WHERE id = ${t.id}`;
            } else {
              await step`
                INSERT INTO task_alerts_sent (task_id, user_id, kind, reminder_at)
                SELECT ${t.id}, r.id, ${stage}::text, ${t.reminder_at}::timestamp FROM unnest(${t.user_ids}::int[]) AS r(id)
                ON CONFLICT (task_id, user_id, kind) DO UPDATE SET reminder_at = EXCLUDED.reminder_at`;
            }
            return notify(
              step,
              t.user_ids,
              {
                type: STAGE_TYPE[stage],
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
                workspaceId: t.workspace_id,
              },
              { createdAt: now.toISOString() },
            );
          });
          if (count > 0) sent[stage].push(t.id);
        } catch (err) {
          result.failed.push(t.id);
          safeReport(onError, err);
        }
      }
    }
    await notifyOverduePhases(tx, now, clock, result, onError);
    return result;
  });
  return pass.ran ? pass.value : EMPTY;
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
