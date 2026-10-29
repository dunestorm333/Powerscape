import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhaseDTO, PhaseListDTO, QuadrantSlaDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";
import { createSession } from "../src/services/authService.js";
import { attachSlaJob, runSlaCheck, startSlaJob } from "../src/services/slaJob.js";
import type { TaskResultDTO } from "../src/services/taskService.js";

// 2030-01-07 is a Monday. The project runs 2030-01-07 .. 2030-03-29.
let ctx: TestContext;
let pid: number;
let general: number;
let owner: { cookie: string; id: number };
let adminId: number;

const req = (method: "GET" | "POST" | "PUT" | "PATCH", url: string, cookie = ctx.admin, payload?: unknown) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
const at = (iso: string) => new Date(iso.length === 10 ? `${iso}T09:00:00.000Z` : iso);
const check = (when: string) => runSlaCheck(ctx.db, at(when));
/** Moves the fake system clock; sessions expire across such jumps, so sign the admin in again. */
function setNow(when: string | Date) {
  vi.setSystemTime(typeof when === "string" ? at(when) : when);
  ctx.admin = `ps_session=${createSession(ctx.db, adminId)}`;
}

async function mkTask(phaseId: number, quadrant: string, extra: Record<string, unknown> = {}): Promise<TaskDTO> {
  const res = await req("POST", `/api/projects/${pid}/tasks`, ctx.admin, {
    phaseId,
    title: `T-${quadrant}`,
    startDate: "2030-01-07",
    dueDate: "2030-03-01",
    quadrant,
    ownerId: owner.id,
    ...extra,
  });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as TaskResultDTO).task;
}
async function mkPhase(name: string, startDate: string): Promise<number> {
  const res = await req("POST", `/api/projects/${pid}/phases`, ctx.admin, { name });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as PhaseDTO).id;
}
const notes = (userId?: number) =>
  ctx.db
    .prepare(`SELECT user_id, type, entity_id, created_at FROM notifications ${userId ? "WHERE user_id = ?" : ""} ORDER BY id`)
    .all(...(userId ? [userId] : [])) as { user_id: number; type: string; entity_id: number; created_at: string }[];
const markers = (taskId: number) =>
  ctx.db.prepare("SELECT sla_at_risk_at, sla_breached_at FROM tasks WHERE id = ?").get(taskId) as {
    sla_at_risk_at: string | null;
    sla_breached_at: string | null;
  };

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  general = ((await req("GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).phases[0]!.id;
  owner = await createUser(ctx, "owner@example.com");
  await req("POST", `/api/projects/${pid}/members`, ctx.admin, { userId: owner.id, role: "editor" });
  adminId = ctx.db.prepare("SELECT id FROM users WHERE email = 'admin@example.com'").pluck().get() as number;
});
afterEach(async () => {
  vi.useRealTimers();
  await ctx.app.close();
});

describe("SLA job transitions", () => {
  it("on track -> at risk (owner told once) -> breached (owner and project owner told once)", async () => {
    // The clock starts on the phase start (2030-01-07): Schedule = 10 working days -> due Mon 2030-01-21.
    const t = await mkTask(general, "schedule");
    expect(t.slaDueDate).toBe("2030-01-21");

    expect(check("2030-01-16")).toEqual({ atRisk: [], breached: [], cleared: [], failed: [] }); // 3 working days left
    expect(notes()).toEqual([]);

    expect(check("2030-01-17").atRisk).toEqual([t.id]); // 2 left = 25% or less
    expect(notes()).toEqual([{ user_id: owner.id, type: "task_sla_at_risk", entity_id: t.id, created_at: "2030-01-17T09:00:00.000Z" }]);
    expect(markers(t.id)).toEqual({ sla_at_risk_at: "2030-01-17T09:00:00.000Z", sla_breached_at: null });

    // Idempotent: re-running, later the same day, the next days and on the due date sends nothing new.
    for (const when of ["2030-01-17", "2030-01-17T16:00:00.000Z", "2030-01-18", "2030-01-21T23:59:00.000Z"]) {
      expect(check(when)).toEqual({ atRisk: [], breached: [], cleared: [], failed: [] });
    }
    expect(notes()).toHaveLength(1);

    expect(check("2030-01-22").breached).toEqual([t.id]);
    expect(notes().slice(1)).toEqual([
      { user_id: owner.id, type: "task_sla_breached", entity_id: t.id, created_at: "2030-01-22T09:00:00.000Z" },
      { user_id: adminId, type: "task_sla_breached", entity_id: t.id, created_at: "2030-01-22T09:00:00.000Z" },
    ]);
    expect(markers(t.id)).toEqual({ sla_at_risk_at: "2030-01-17T09:00:00.000Z", sla_breached_at: "2030-01-22T09:00:00.000Z" });
    check("2030-01-23");
    check("2030-02-28");
    expect(notes()).toHaveLength(3);

    const payload = JSON.parse(ctx.db.prepare("SELECT payload FROM notifications ORDER BY id DESC").pluck().get() as string);
    expect(payload).toEqual({ projectId: pid, projectName: "Alpha", taskId: t.id, taskTitle: "T-schedule", quadrant: "schedule", slaDueDate: "2030-01-21" });
  });

  it("a task found already breached (server down) gets only the breach notice; owners are deduplicated", async () => {
    const t = await mkTask(general, "do", { ownerId: adminId });
    check("2030-02-01");
    expect(notes().map((n) => [n.user_id, n.type])).toEqual([[adminId, "task_sla_breached"]]);
    expect(markers(t.id).sla_at_risk_at).toBe("2030-02-01T09:00:00.000Z");
  });

  it("counts working days across weekends", async () => {
    // A phase whose first task starts Friday 2030-01-11: Do (1 day) is due Mon 14, Delegate (3 days) Wed 16.
    const fri = await mkPhase("Friday", "2030-01-11");
    const doTask = await mkTask(fri, "do", { startDate: "2030-01-11" });
    const delegate = await mkTask(fri, "delegate", { startDate: "2030-01-11" });
    expect([doTask.slaDueDate, delegate.slaDueDate]).toEqual(["2030-01-14", "2030-01-16"]);

    check("2030-01-12"); // Saturday
    check("2030-01-13"); // Sunday
    expect(notes()).toEqual([]);
    check("2030-01-14"); // Do is due today: at risk
    expect(notes().map((n) => [n.type, n.entity_id])).toEqual([["task_sla_at_risk", doTask.id]]);
    check("2030-01-15"); // Do breached; Delegate has 1 of 3 days left (> 25%): on track
    expect(notes().map((n) => [n.type, n.entity_id])).toEqual([
      ["task_sla_at_risk", doTask.id],
      ["task_sla_breached", doTask.id],
      ["task_sla_breached", doTask.id],
    ]);
    check("2030-01-16");
    check("2030-01-17");
    expect(notes().filter((n) => n.entity_id === delegate.id).map((n) => n.type)).toEqual([
      "task_sla_at_risk",
      "task_sla_breached",
      "task_sla_breached",
    ]);
  });

  it("doesn't tick before the phase starts or while the phase is blocked", async () => {
    const t = await mkTask(general, "do", { startDate: "2030-01-07", dueDate: "2030-01-11" });
    expect(check("2030-01-01")).toEqual({ atRisk: [], breached: [], cleared: [], failed: [] });

    const later = await mkPhase("Later", "2030-01-14");
    const waiting = await mkTask(later, "do", { startDate: "2030-01-14" });
    await req("POST", `/api/phases/${later}/dependencies`, ctx.admin, { predecessorId: general });
    expect((await req("GET", `/api/tasks/${waiting.id}`)).json()).toMatchObject({ slaStartedAt: null, slaStatus: "not_started" });
    check("2030-06-01");
    expect(notes().filter((n) => n.entity_id === waiting.id)).toEqual([]);

    // Unblocking starts the clock; from then on the job tracks it.
    await req("PATCH", `/api/tasks/${t.id}`, ctx.admin, { status: "done" });
    const started = (await req("GET", `/api/tasks/${waiting.id}`)).json() as TaskDTO;
    expect(started.slaDueDate).toBe("2030-01-15");
    check("2030-01-15");
    expect(notes(owner.id).map((n) => [n.type, n.entity_id])).toEqual([
      ["task_sla_breached", t.id], // from the 2030-06-01 pass
      ["phase_unblocked", later],
      ["task_sla_at_risk", waiting.id],
    ]);
  });

  it("skips tasks of paused (on hold) projects and done tasks", async () => {
    const t = await mkTask(general, "do");
    const done = await mkTask(general, "do");
    await req("PATCH", `/api/tasks/${done.id}`, ctx.admin, { status: "done" });
    await req("PATCH", `/api/projects/${pid}`, ctx.admin, { status: "on_hold" });
    check("2030-02-01");
    expect(notes()).toEqual([]);
    await req("PATCH", `/api/projects/${pid}`, ctx.admin, { status: "active" });
    check("2030-02-01");
    expect(notes().map((n) => [n.type, n.entity_id])).toEqual([
      ["task_sla_breached", t.id],
      ["task_sla_breached", t.id],
    ]);
  });

  it("skips tasks of archived and completed projects, but not of active ones", async () => {
    const t = await mkTask(general, "do");
    for (const status of ["archived", "completed"]) {
      await req("PATCH", `/api/projects/${pid}`, ctx.admin, { status });
      expect(check("2030-02-01")).toEqual({ atRisk: [], breached: [], cleared: [], failed: [] });
      expect(notes()).toEqual([]);
    }
    await req("PATCH", `/api/projects/${pid}`, ctx.admin, { status: "active" });
    expect(check("2030-02-01").breached).toEqual([t.id]);
  });

  it("a restarted clock notifies again; an unchanged clock restored by undo does not", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    setNow("2030-01-14");
    // Started Mon 14 (after the phase start): Schedule -> due Mon 28.
    const t = await mkTask(general, "schedule");
    expect(t.slaDueDate).toBe("2030-01-28");
    const renamed = (await (await req("PATCH", `/api/tasks/${t.id}`, ctx.admin, { title: "Renamed" })).json()) as TaskResultDTO;

    setNow("2030-01-24");
    runSlaCheck(ctx.db); // the job's default clock: 2 working days left
    expect(notes().map((n) => n.type)).toEqual(["task_sla_at_risk"]);

    // The job's marker doesn't count as an edit, so undo still works, and it keeps the marker
    // (same clock), so the job doesn't notify about it again.
    expect((await req("POST", `/api/audit/batches/${renamed.batchId}/undo`, ctx.admin, {})).statusCode).toBe(200);
    expect(markers(t.id).sla_at_risk_at).toBe("2030-01-24T09:00:00.000Z");
    runSlaCheck(ctx.db);
    expect(notes()).toHaveLength(1);

    // Reclassifying Schedule -> Do restarts the clock now: 1 working day, due Fri 25 (at risk today).
    const reclassified = (await (await req("PATCH", `/api/tasks/${t.id}`, ctx.admin, { quadrant: "do" })).json()) as TaskResultDTO;
    expect(reclassified.task).toMatchObject({ slaDueDate: "2030-01-25", slaStatus: "on_track" });
    expect(markers(t.id)).toEqual({ sla_at_risk_at: null, sla_breached_at: null });
    setNow("2030-01-25");
    runSlaCheck(ctx.db);
    expect(notes().map((n) => n.type)).toEqual(["task_sla_at_risk", "task_sla_at_risk"]);
  });

  it("clears markers when a task is back on track, so a later slip notifies again", async () => {
    const t = await mkTask(general, "schedule");
    check("2030-01-17");
    // Moving the clock's due date later (as a pause will in Phase 4) puts it back on track.
    ctx.db.prepare("UPDATE tasks SET sla_due_date = '2030-02-15' WHERE id = ?").run(t.id);
    expect(check("2030-01-18").cleared).toEqual([t.id]);
    expect(markers(t.id)).toEqual({ sla_at_risk_at: null, sla_breached_at: null });
    check("2030-02-14");
    expect(notes().map((n) => n.type)).toEqual(["task_sla_at_risk", "task_sla_at_risk"]);
  });
});

describe("SLA job error isolation", () => {
  it("a corrupt task is reported and skipped; the others are still checked, on every pass", async () => {
    const corrupt = await mkTask(general, "do");
    const good = await mkTask(general, "do");
    ctx.db.prepare("UPDATE tasks SET sla_due_date = 'garbage' WHERE id = ?").run(corrupt.id);
    const errors: unknown[] = [];

    const first = runSlaCheck(ctx.db, at("2030-01-08"), (err) => errors.push(err));
    expect(first).toEqual({ atRisk: [good.id], breached: [], cleared: [], failed: [corrupt.id] });
    expect(String(errors[0])).toContain(`Task ${corrupt.id} has malformed SLA dates`);
    expect(notes().map((n) => [n.type, n.entity_id])).toEqual([["task_sla_at_risk", good.id]]);

    // The next pass fails on it again but still moves the good task on, without repeating notices.
    const second = runSlaCheck(ctx.db, at("2030-01-09"), (err) => errors.push(err));
    expect(second).toEqual({ atRisk: [], breached: [good.id], cleared: [], failed: [corrupt.id] });
    expect(errors).toHaveLength(2);
    expect(markers(corrupt.id)).toEqual({ sla_at_risk_at: null, sla_breached_at: null });
  });

  it("a task whose notification can't be written keeps no marker (retried next pass); others commit", async () => {
    const failing = await mkTask(general, "do");
    const good = await mkTask(general, "do");
    ctx.db.exec(`CREATE TRIGGER fail_notify BEFORE INSERT ON notifications WHEN NEW.entity_id = ${failing.id}
                 BEGIN SELECT RAISE(ABORT, 'notifications unavailable'); END`);
    const errors: unknown[] = [];
    expect(runSlaCheck(ctx.db, at("2030-01-08"), (err) => errors.push(err))).toMatchObject({
      atRisk: [good.id],
      failed: [failing.id],
    });
    // Its marker rolled back with the failed notice, so the notice isn't lost.
    expect(markers(failing.id)).toEqual({ sla_at_risk_at: null, sla_breached_at: null });
    expect(markers(good.id).sla_at_risk_at).toBe("2030-01-08T09:00:00.000Z");

    ctx.db.exec("DROP TRIGGER fail_notify");
    expect(check("2030-01-08")).toEqual({ atRisk: [failing.id], breached: [], cleared: [], failed: [] });
    expect(notes().map((n) => [n.type, n.entity_id])).toEqual([
      ["task_sla_at_risk", good.id],
      ["task_sla_at_risk", failing.id],
    ]);
  });

  it("an onError that itself throws neither stops the pass nor escapes the timer", async () => {
    const bad1 = await mkTask(general, "do");
    const bad2 = await mkTask(general, "do");
    const good = await mkTask(general, "do");
    ctx.db.prepare("UPDATE tasks SET sla_started_at = 'not a time' WHERE id IN (?, ?)").run(bad1.id, bad2.id);
    const throwing = () => {
      throw new Error("logger down");
    };
    expect(runSlaCheck(ctx.db, at("2030-01-08"), throwing)).toMatchObject({ atRisk: [good.id], failed: [bad1.id, bad2.id] });
    const stop = startSlaJob(ctx.db, { now: () => at("2030-01-08"), setInterval: () => "h", clearInterval: () => {}, onError: throwing });
    stop();
    // A failure of the whole pass reaches the throwing handler too, and is swallowed.
    ctx.db.exec("ALTER TABLE tasks RENAME TO tasks_gone");
    expect(() => startSlaJob(ctx.db, { now: () => at("2030-01-08"), setInterval: () => "h", clearInterval: () => {}, onError: throwing })()).not.toThrow();
    ctx.db.exec("ALTER TABLE tasks_gone RENAME TO tasks");
  });

  it("the timer reports a bad task through onError and keeps notifying the rest", async () => {
    const corrupt = await mkTask(general, "do");
    const good = await mkTask(general, "do");
    ctx.db.prepare("UPDATE tasks SET sla_started_at = 'not a time' WHERE id = ?").run(corrupt.id);
    const errors: unknown[] = [];
    const stop = startSlaJob(ctx.db, {
      now: () => at("2030-01-08"),
      setInterval: () => "h",
      clearInterval: () => {},
      onError: (err) => errors.push(err),
    });
    stop();
    expect(errors).toHaveLength(1);
    expect(notes().map((n) => n.entity_id)).toEqual([good.id]);
  });
});

describe("met / missed on completion", () => {
  it("records met when done by the SLA due date (a calendar day, UTC) and missed after it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    setNow(new Date("2030-01-07T15:00:00.000Z"));
    const onTime = await mkTask(general, "do");
    const late = await mkTask(general, "do");
    expect(onTime.slaDueDate).toBe("2030-01-08");

    setNow(new Date("2030-01-08T23:30:00.000Z")); // last minutes of the due date
    expect(((await req("PATCH", `/api/tasks/${onTime.id}`, ctx.admin, { status: "done" })).json() as TaskResultDTO).task).toMatchObject({
      slaMet: true,
      slaStatus: "met",
    });
    setNow(new Date("2030-01-09T00:30:00.000Z"));
    expect(((await req("PATCH", `/api/tasks/${late.id}`, ctx.admin, { status: "done" })).json() as TaskResultDTO).task).toMatchObject({
      slaMet: false,
      slaStatus: "missed",
    });
    // The job leaves finished tasks alone.
    runSlaCheck(ctx.db);
    expect(notes()).toEqual([]);
  });
});

describe("the SLA job timer", () => {
  it("runs once on start and on every interval with its injected clock, and stops cleanly", async () => {
    const t = await mkTask(general, "schedule");
    const clock = { now: at("2030-01-10") };
    let tick: (() => void) | null = null;
    const cleared: unknown[] = [];
    const stop = startSlaJob(ctx.db, {
      intervalMs: 1000,
      now: () => clock.now,
      setInterval: (fn, ms) => {
        expect(ms).toBe(1000);
        tick = fn;
        return "handle";
      },
      clearInterval: (h) => cleared.push(h),
    });
    expect(notes()).toEqual([]);
    clock.now = at("2030-01-17");
    tick!();
    expect(notes().map((n) => [n.type, n.entity_id])).toEqual([["task_sla_at_risk", t.id]]);
    stop();
    expect(cleared).toEqual(["handle"]);
    clock.now = at("2030-01-22");
    tick!(); // a tick already queued when it stopped does nothing
    expect(notes()).toHaveLength(1);
  });

  it("attached to a server like server.ts does, it stops when the server closes", async () => {
    const own = await setup();
    let ticks = 0;
    let stopped = false;
    attachSlaJob(own.app, own.db, {
      now: () => {
        ticks++;
        return at("2030-01-10");
      },
      setInterval: () => "h",
      clearInterval: () => {
        stopped = true;
      },
    });
    await own.app.ready();
    expect([ticks, stopped]).toEqual([1, false]);
    await own.app.close();
    expect(stopped).toBe(true);
  });

  it("uses the real timers by default and keeps running after a failed pass", async () => {
    vi.useFakeTimers();
    const errors: unknown[] = [];
    let calls = 0;
    const stop = startSlaJob(ctx.db, {
      now: () => {
        calls++;
        return new Date(Number.NaN); // makes the pass throw
      },
      onError: (err) => errors.push(err),
    });
    expect(calls).toBe(1);
    vi.advanceTimersByTime(15 * 60_000);
    expect(calls).toBe(2);
    expect(errors).toHaveLength(2);
    stop();
    vi.advanceTimersByTime(60 * 60_000);
    expect(calls).toBe(2);
  });
});

describe("SLA presets", () => {
  it("everyone signed in reads them; only system admins change them", async () => {
    const res = await req("GET", "/api/sla-presets", owner.cookie);
    expect(res.statusCode).toBe(200);
    expect((res.json() as QuadrantSlaDTO[]).map((p) => [p.quadrant, p.targetWorkingDays])).toEqual([
      ["do", 1],
      ["schedule", 10],
      ["delegate", 3],
      ["eliminate", 20],
    ]);
    expect((await ctx.app.inject({ method: "GET", url: "/api/sla-presets" })).statusCode).toBe(401);
    expect((await req("PUT", "/api/sla-presets", owner.cookie, { do: 2 })).statusCode).toBe(403);
    // A project admin is not a system admin.
    await req("POST", `/api/projects/${pid}/members`, ctx.admin, { userId: owner.id, role: "admin" });
    expect((await req("PUT", "/api/sla-presets", owner.cookie, { do: 2 })).statusCode).toBe(403);

    for (const bad of [{ do: 0 }, { do: 1.5 }, {}, { urgent: 3 }, { do: "2" }]) {
      expect((await req("PUT", "/api/sla-presets", ctx.admin, bad)).statusCode).toBe(400);
    }
    const updated = await req("PUT", "/api/sla-presets", ctx.admin, { do: 2, eliminate: 15 });
    expect(updated.statusCode).toBe(200);
    expect((updated.json() as QuadrantSlaDTO[]).find((p) => p.quadrant === "do")).toMatchObject({
      targetWorkingDays: 2,
      updatedBy: adminId,
    });
  });

  it("a change applies to tasks classified afterwards; existing SLA due dates are kept", async () => {
    const existing = await mkTask(general, "do");
    const toReclassify = await mkTask(general, "schedule");
    expect(existing.slaDueDate).toBe("2030-01-08");
    await req("PUT", "/api/sla-presets", ctx.admin, { do: 3 });

    expect((await req("GET", `/api/tasks/${existing.id}`)).json()).toMatchObject({ slaDueDate: "2030-01-08" });
    // Moving the existing task's dates or phase keeps its SLA length too.
    const other = await mkPhase("Other", "2030-01-07");
    const moved = (await (await req("PATCH", `/api/tasks/${existing.id}`, ctx.admin, { phaseId: other, startDate: "2030-03-01", dueDate: "2030-03-04" })).json()) as TaskResultDTO;
    // Other starts when General ends (2030-03-01): the clock waits for it but keeps its 1-day length.
    expect(moved.task.slaDueDate).toBe("2030-03-04");

    expect((await mkTask(general, "do")).slaDueDate).toBe("2030-01-10");
    const reclassified = (await (await req("PATCH", `/api/tasks/${toReclassify.id}`, ctx.admin, { quadrant: "do" })).json()) as TaskResultDTO;
    expect(reclassified.task.slaDueDate).toBe("2030-01-10");
  });
});
