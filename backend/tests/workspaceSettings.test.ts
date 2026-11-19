import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MoveResultDTO, PhaseListDTO, WorkspaceSettingsDTO } from "@powerscape/shared";
import { addUnscheduledPhase, as, createPhase, createProject, createUser, setup, type TestContext } from "./helpers.js";

// 2030-01-07 is a Monday; 2030-01-12 and 2030-01-13 are a weekend.
let ctx: TestContext;
let pid: number;

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
});
afterEach(async () => {
  await ctx.app.close();
});

const settings = (cookie = ctx.admin) => as(ctx, cookie, { method: "GET", url: "/api/workspace/settings" });
const setWeekends = (on: boolean, cookie = ctx.admin) =>
  as(ctx, cookie, { method: "PATCH", url: "/api/workspace/settings", payload: { workingWeekends: on } });
const post = (url: string, payload: object) => as(ctx, ctx.admin, { method: "POST", url, payload });
const phases = async () =>
  ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}/phases` })).json() as PhaseListDTO).phases;

describe("workspace settings", () => {
  it("default to weekdays only, and only system admins change them", async () => {
    expect((await settings()).json()).toEqual({ workingWeekends: false, timeZone: "UTC", teamBoardColor: "#6366f1", emailNotifications: true });
    const member = await createUser(ctx, "m@example.com");
    expect((await settings(member.cookie)).json()).toEqual({ workingWeekends: false, timeZone: "UTC", teamBoardColor: "#6366f1", emailNotifications: true });
    expect((await setWeekends(true, member.cookie)).statusCode).toBe(403);
    const res = await setWeekends(true);
    expect(res.statusCode).toBe(200);
    expect(res.json() as WorkspaceSettingsDTO).toEqual({ workingWeekends: true, timeZone: "UTC", teamBoardColor: "#6366f1", emailNotifications: true });
    expect((await settings(member.cookie)).json()).toEqual({ workingWeekends: true, timeZone: "UTC", teamBoardColor: "#6366f1", emailNotifications: true });
  });

  it("keep the email master switch across changes, and only admins turn it", async () => {
    const member = await createUser(ctx, "m@example.com");
    const patch = (payload: object, cookie = ctx.admin) => as(ctx, cookie, { method: "PATCH", url: "/api/workspace/settings", payload });
    expect((await patch({ emailNotifications: false }, member.cookie)).statusCode).toBe(403);
    expect((await settings()).json().emailNotifications).toBe(true);
    expect((await patch({ emailNotifications: "no" })).statusCode).toBe(400);
    const off = await patch({ emailNotifications: false });
    expect(off.statusCode).toBe(200);
    expect(off.json()).toEqual({ workingWeekends: false, timeZone: "UTC", teamBoardColor: "#6366f1", emailNotifications: false });
    // Other changes leave it off; members can read it.
    expect((await setWeekends(true)).json()).toEqual({ workingWeekends: true, timeZone: "UTC", teamBoardColor: "#6366f1", emailNotifications: false });
    expect((await settings(member.cookie)).json().emailNotifications).toBe(false);
    expect((await patch({ emailNotifications: true })).json().emailNotifications).toBe(true);
  });
});

describe("without working weekends", () => {
  it("refuses phases and projects that start or end on a weekend", async () => {
    const sat = await addUnscheduledPhase(ctx, ctx.admin, pid, "Sat");
    const phase = await post(`/api/phases/${sat}/move`, { startDate: "2030-01-12", endDate: "2030-01-12" });
    expect(phase.statusCode).toBe(400);
    expect(phase.json().error).toMatch(/weekend/);
    const A = (await phases())[0]!.id;
    expect((await post(`/api/phases/${A}/move`, { endDate: "2030-01-13" })).statusCode).toBe(400);
    expect((await post(`/api/projects/${pid}/move`, { startDate: "2030-01-07", predictedEndDate: "2030-03-30" })).statusCode).toBe(400);
    const project = await post("/api/projects", { name: "Weekend", startDate: "2030-01-12", predictedEndDate: "2030-01-18" });
    expect(project.statusCode).toBe(400);
  });

  it("shifts by working days, skipping weekends", async () => {
    const res = await post(`/api/projects/${pid}/move`, { startDate: "2030-01-14", predictedEndDate: "2030-04-05" });
    expect((res.json() as MoveResultDTO).changes[0]).toMatchObject({ newStart: "2030-01-14" });
    // The project's phase moved five working days: Monday to the next Monday.
    expect((await phases())[0]).toMatchObject({ startDate: "2030-01-14" });
  });
});

describe("with working weekends", () => {
  beforeEach(async () => {
    await setWeekends(true);
  });

  it("allows phases and projects on weekends", async () => {
    const sat = await createPhase(ctx, ctx.admin, pid, "Sat", "2030-01-12", "2030-01-13");
    expect((await phases()).find((p) => p.id === sat)).toMatchObject({ startDate: "2030-01-12", endDate: "2030-01-13" });
    const project = await post("/api/projects", { name: "Weekend", startDate: "2030-01-12", predictedEndDate: "2030-01-19" });
    expect(project.statusCode).toBe(201);
  });

  it("counts every day when shifting", async () => {
    const A = (await phases())[0]!.id;
    await ctx.db`UPDATE project_phases SET end_date = '2030-01-11' WHERE id = ${A}`;
    const B = await createPhase(ctx, ctx.admin, pid, "B", "2030-01-12", "2030-01-13");
    await post(`/api/phases/${B}/dependencies`, { predecessorId: A });
    // A ends one day later, so B (two days) moves to the Sunday and Monday, not the next week.
    await post(`/api/phases/${A}/move`, { endDate: "2030-01-12" });
    expect((await phases()).find((p) => p.id === B)).toMatchObject({ startDate: "2030-01-13", endDate: "2030-01-14" });
  });
});
