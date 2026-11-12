import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationDTO, NotificationListDTO, PhaseListDTO } from "@powerscape/shared";
import { runReminderCheck } from "../src/services/reminderJob.js";
import { setWorkspaceTimezone } from "../src/services/workspaceTime.js";
import { as, createPhase, createProject, createUser, setup, type TestContext } from "./helpers.js";

// Phase overdue notification (PROJECT_PLAN.md §2.4 "Phase escalation"): the project owner hears
// once, from the reminder job, when a phase's end date passes with tasks still open.

let ctx: TestContext;
let pid: number;
let phase: number;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-01-10T09:00:00.000Z"));
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  phase = await createPhase(ctx, ctx.admin, pid, "Build", "2030-01-07", "2030-01-11"); // ends Friday the 11th
});
afterEach(async () => {
  vi.useRealTimers();
  setWorkspaceTimezone("UTC");
  await ctx.app.close();
});

async function mkTask(phaseId: number, extra: Record<string, unknown> = {}, projectId = pid): Promise<number> {
  const res = await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${projectId}/tasks`, payload: { phaseId, title: "T", ...extra } });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as { task: { id: number } }).task.id;
}
const run = async (iso: string) => (await runReminderCheck(ctx.db, new Date(iso))).phaseOverdue;
const notifications = async (cookie = ctx.admin): Promise<NotificationDTO[]> =>
  ((await as(ctx, cookie, { method: "GET", url: "/api/notifications" })).json() as NotificationListDTO).notifications.filter(
    (n) => n.type === "phase_overdue",
  );
const escalation = async (phaseId: number, projectId = pid) =>
  ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${projectId}/phases` })).json() as PhaseListDTO).phases.find(
    (p) => p.id === phaseId,
  )!.escalation;

describe("phase overdue notification", () => {
  it("notifies the owner once, on the first pass after the end date passes with a task open", async () => {
    await mkTask(phase);
    await mkTask(phase, { status: "done" });
    expect(await run("2030-01-11T23:59:00.000Z")).toEqual([]); // still the end date
    expect(await run("2030-01-12T00:00:00.000Z")).toEqual([phase]);
    expect(await run("2030-01-12T00:01:00.000Z")).toEqual([]);
    expect(await run("2030-01-15T09:00:00.000Z")).toEqual([]);

    const [n, ...rest] = await notifications();
    expect(rest).toEqual([]);
    expect(n).toMatchObject({
      type: "phase_overdue",
      entityType: "phase",
      entityId: phase,
      payload: { projectId: pid, projectName: "Alpha", phaseId: phase, phaseName: "Build", endDate: "2030-01-11" },
    });
  });

  it("matches the phase's escalation level", async () => {
    await mkTask(phase);
    expect(await escalation(phase)).toBe("behind"); // the 10th: 0% done, most of the time gone
    vi.setSystemTime(new Date("2030-01-12T09:00:00.000Z"));
    expect(await escalation(phase)).toBe("overdue");
  });

  it("skips empty and all-done phases", async () => {
    const done = await createPhase(ctx, ctx.admin, pid, "Done", "2030-01-07", "2030-01-11");
    await mkTask(done, { status: "done" });
    expect(await run("2030-01-12T09:00:00.000Z")).toEqual([]); // `phase` is empty
    expect(await notifications()).toEqual([]);
  });

  it("skips phases of archived and completed projects", async () => {
    await mkTask(phase);
    for (const status of ["archived", "completed"]) {
      await ctx.db`UPDATE projects SET status = ${status} WHERE id = ${pid}`;
      expect(await run("2030-01-12T09:00:00.000Z")).toEqual([]);
    }
    await ctx.db`UPDATE projects SET status = 'active' WHERE id = ${pid}`;
    expect(await run("2030-01-12T09:05:00.000Z")).toEqual([phase]);
  });

  it("notifies again when the end date moves past today and then passes again", async () => {
    await mkTask(phase);
    expect(await run("2030-01-12T09:00:00.000Z")).toEqual([phase]);
    // Extended but still in the past: the same episode, no second notice.
    await ctx.db`UPDATE project_phases SET end_date = '2030-01-12' WHERE id = ${phase}`;
    expect(await run("2030-01-14T09:00:00.000Z")).toEqual([]);
    // Extended past today: no longer overdue, so the next passing is a new episode.
    await ctx.db`UPDATE project_phases SET end_date = '2030-01-18' WHERE id = ${phase}`;
    expect(await run("2030-01-14T09:01:00.000Z")).toEqual([]);
    expect(await run("2030-01-18T23:59:00.000Z")).toEqual([]);
    expect(await run("2030-01-19T00:00:00.000Z")).toEqual([phase]);
    expect((await notifications()).map((n) => (n.payload as { endDate: string }).endDate)).toEqual(["2030-01-18", "2030-01-11"]);
  });

  it("follows the owner's overdue switches", async () => {
    await mkTask(phase);
    await as(ctx, ctx.admin, { method: "PATCH", url: "/api/auth/me", payload: { notificationSettings: { overdue: false, overdueEmail: false } } });
    expect(await run("2030-01-12T09:00:00.000Z")).toEqual([]);
    expect(await notifications()).toEqual([]);
  });

  it("reaches only the project owner, not subscribers or task owners", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: bob.id, role: "editor" } });
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/subscribers`, payload: { userId: bob.id, role: "notify" } });
    await mkTask(phase, { ownerId: bob.id });
    expect(await run("2030-01-12T09:00:00.000Z")).toEqual([phase]);
    expect(await notifications()).toHaveLength(1);
    expect(await notifications(bob.cookie)).toEqual([]);
  });

  it("includes blocked phases", async () => {
    const first = await createPhase(ctx, ctx.admin, pid, "Design", "2030-01-02", "2030-01-04");
    const res = await as(ctx, ctx.admin, { method: "POST", url: `/api/phases/${phase}/dependencies`, payload: { predecessorId: first } });
    expect(res.statusCode).toBe(201);
    await mkTask(first);
    await mkTask(phase);
    const list = (await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}/phases` })).json() as PhaseListDTO;
    expect(list.phases.find((p) => p.id === phase)!.isBlocked).toBe(true);
    const sent = await run("2030-01-12T09:00:00.000Z");
    expect(sent).toContain(phase);
    expect(sent).toContain(first);
  });

  it("skips the personal board, whose phases have no dates", async () => {
    const board = ((await as(ctx, ctx.admin, { method: "GET", url: "/api/personal-project" })).json() as { project: { id: number } }).project.id;
    const list = (await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${board}/phases` })).json() as PhaseListDTO;
    await mkTask(list.phases[0]!.id, {}, board);
    expect(await run("2031-01-01T09:00:00.000Z")).toEqual([]);
    expect(await escalation(list.phases[0]!.id, board)).toBe("on_track");
  });
});
