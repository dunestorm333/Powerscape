import type { FastifyInstance } from "fastify";
import { defaultCalendar, slaStatus } from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";
import { notify } from "./notificationService.js";
import type { TaskRow } from "./phaseService.js";

/**
 * The background SLA check (spec §2.6): every 15 minutes it finds open tasks whose SLA has
 * become at risk or breached, records it (`sla_at_risk_at`, `sla_breached_at`) and notifies:
 * the task owner when a task becomes at risk; the owner and the project owner when it breaches.
 *
 * Each notification is sent once per SLA clock. A marker counts only if it was set after the
 * current clock started; a restarted clock (reclassified, moved, re-blocked) starts clean.
 * Markers on tasks back on track (e.g. their due date moved later) are cleared, so a later
 * slip notifies again. Met/missed is recorded when a task is completed (taskService), not here.
 *
 * Time zone: SLA dates are calendar dates in UTC, the same rule as every other date in the app
 * (an SLA clock starts on the UTC date of `sla_started_at`, `isSlaMet` compares the UTC date of
 * the completion time). "Today" here is the UTC date of the job's clock.
 *
 * Tasks of paused (on hold) projects are skipped: no at-risk or breach notifications while a
 * project is paused (spec §2.7). Marker writes don't touch `updated_at`: they are bookkeeping by
 * the system, not edits, so they don't block undoing a user's change.
 */

const cal = defaultCalendar;

export const SLA_JOB_INTERVAL_MS = 15 * 60_000;

export interface SlaCheckResult {
  atRisk: number[];
  breached: number[];
  cleared: number[];
}

type JobRow = TaskRow & { project_owner_id: number; project_name: string };

/** One pass of the SLA job at `now`. Idempotent: running it again at the same time does nothing. */
export function runSlaCheck(db: DB, now: Date = new Date()): SlaCheckResult {
  const at = now.toISOString();
  const today = at.slice(0, 10);
  const result: SlaCheckResult = { atRisk: [], breached: [], cleared: [] };
  db.transaction(() => {
    const rows = db
      .prepare(
        `SELECT t.*, p.owner_id AS project_owner_id, p.name AS project_name
         FROM tasks t JOIN projects p ON p.id = t.project_id
         WHERE t.status <> 'done' AND t.sla_started_at IS NOT NULL AND t.sla_due_date IS NOT NULL
           AND t.sla_days IS NOT NULL AND p.status <> 'on_hold'
         ORDER BY t.id`,
      )
      .all() as JobRow[];
    const setMarkers = db.prepare("UPDATE tasks SET sla_at_risk_at = ?, sla_breached_at = ? WHERE id = ?");

    for (const t of rows) {
      const status = slaStatus(
        { slaStartedAt: t.sla_started_at, slaDueDate: t.sla_due_date, slaDays: t.sla_days!, completed: null, today },
        cal,
      );
      // A marker set before this clock started belongs to an earlier clock.
      const current = (marker: string | null) => (marker !== null && marker >= t.sla_started_at! ? marker : null);
      const atRisk = current(t.sla_at_risk_at);
      const breached = current(t.sla_breached_at);
      const payload = {
        projectId: t.project_id,
        projectName: t.project_name,
        taskId: t.id,
        taskTitle: t.title,
        quadrant: t.eisenhower_quadrant,
        slaDueDate: t.sla_due_date,
      };

      if (status === "breached") {
        if (breached) continue;
        // Straight to breached (e.g. the server was down) sends only the breach notice.
        setMarkers.run(atRisk ?? at, at, t.id);
        notify(db, [t.owner_id, t.project_owner_id], { type: "task_sla_breached", entityType: "task", entityId: t.id, payload }, { createdAt: at });
        result.breached.push(t.id);
      } else if (status === "at_risk") {
        if (atRisk && !t.sla_breached_at) continue;
        setMarkers.run(atRisk ?? at, null, t.id);
        if (!atRisk) {
          notify(db, [t.owner_id], { type: "task_sla_at_risk", entityType: "task", entityId: t.id, payload }, { createdAt: at });
          result.atRisk.push(t.id);
        }
      } else if (t.sla_at_risk_at !== null || t.sla_breached_at !== null) {
        setMarkers.run(null, null, t.id);
        result.cleared.push(t.id);
      }
    }
  })();
  return result;
}

export interface SlaJobOptions {
  intervalMs?: number;
  /** The job's clock. */
  now?: () => Date;
  /** Timer functions, injectable for tests. */
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  onError?: (err: unknown) => void;
}

/**
 * Starts the SLA job: one pass now, then every `intervalMs`. Returns a function that stops it.
 * Started by server.ts only, so tests never run it unless they call it.
 */
export function startSlaJob(db: DB, options: SlaJobOptions = {}): () => void {
  const now = options.now ?? (() => new Date());
  const set = options.setInterval ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  const clear = options.clearInterval ?? ((h: unknown) => clearInterval(h as ReturnType<typeof setInterval>));
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    try {
      runSlaCheck(db, now());
    } catch (err) {
      options.onError?.(err);
    }
  };
  tick();
  const handle = set(tick, options.intervalMs ?? SLA_JOB_INTERVAL_MS);
  (handle as { unref?: () => void } | null)?.unref?.();
  return () => {
    stopped = true;
    clear(handle);
  };
}

/** Starts the SLA job for a server and stops it when the server closes (before the database does). */
export function attachSlaJob(app: FastifyInstance, db: DB, options: SlaJobOptions = {}): void {
  app.stopOnClose.push(startSlaJob(db, { onError: (err) => app.log.error({ err }, "SLA check failed"), ...options }));
}
