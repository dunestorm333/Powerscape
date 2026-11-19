import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MoveResultDTO } from "@powerscape/shared";
import { as, createPhase, createProject, createUser, setup, value, type TestContext } from "./helpers.js";

let ctx: TestContext;
let pid: number;
let phaseId: number;
type User = { cookie: string; id: number };
let owner: User;
let projectAdmin: User;
let workspaceAdmin: User;
let editor: User;
let viewer: User;
let subscriber: User;

const call = (cookie: string, method: "GET" | "POST" | "PATCH", url: string, payload?: object) =>
  as(ctx, cookie, { method, url, ...(payload ? { payload } : {}) });

const MOVE = { startDate: "2030-01-14", predictedEndDate: "2030-04-05" };
const dates = async () =>
  (await ctx.db<{ start_date: string; predicted_end_date: string }[]>`SELECT start_date, predicted_end_date FROM projects WHERE id = ${pid}`)[0];
const phaseDates = async () => (await ctx.db<{ start_date: string; end_date: string }[]>`SELECT start_date, end_date FROM project_phases WHERE id = ${phaseId}`)[0];

beforeEach(async () => {
  ctx = await setup();
  owner = await createUser(ctx, "owner@example.com");
  projectAdmin = await createUser(ctx, "padmin@example.com");
  workspaceAdmin = await createUser(ctx, "wadmin@example.com", "workspace_admin");
  editor = await createUser(ctx, "editor@example.com");
  viewer = await createUser(ctx, "viewer@example.com");
  subscriber = await createUser(ctx, "subscriber@example.com");
  pid = await createProject(ctx, owner.cookie, "Alpha", "2030-01-07", "2030-03-29");
  phaseId = await value<number>(ctx.db`SELECT id FROM project_phases WHERE project_id = ${pid}`);
  for (const [user, role] of [
    [projectAdmin, "admin"],
    [editor, "editor"],
    [viewer, "viewer"],
  ] as const) {
    await call(owner.cookie, "POST", `/api/projects/${pid}/members`, { userId: user.id, role });
  }
  await call(owner.cookie, "POST", `/api/projects/${pid}/subscribers`, { userId: subscriber.id, role: "cc" });
});
afterEach(async () => {
  await ctx.app.close();
});

describe("rescheduling a project or its phases", () => {
  it("is allowed to the owner, a project admin, a workspace admin and the Global Admin", async () => {
    for (const cookie of [owner.cookie, projectAdmin.cookie, workspaceAdmin.cookie, ctx.admin]) {
      const current = (await dates())!;
      const next = current.start_date === "2030-01-07" ? MOVE : { startDate: "2030-01-07", predictedEndDate: "2030-03-29" };
      expect((await call(cookie, "POST", `/api/projects/${pid}/move/preview`, next)).statusCode).toBe(200);
      expect((await call(cookie, "POST", `/api/projects/${pid}/move`, next)).statusCode).toBe(200);
      expect((await dates())!.start_date).toBe(next.startDate);

      const { start_date } = (await phaseDates())!;
      const end = start_date === "2030-01-07" ? "2030-01-25" : "2030-01-18";
      const phaseMove = { startDate: "2030-01-07", endDate: end };
      // Line the project up so the phase fits inside it, whoever moved it last.
      await call(ctx.admin, "POST", `/api/projects/${pid}/move`, { startDate: "2030-01-07", predictedEndDate: "2030-03-29" });
      expect((await call(cookie, "POST", `/api/phases/${phaseId}/move`, phaseMove)).statusCode).toBe(200);
      const schedule = { phases: [{ id: phaseId, startDate: "2030-01-07", endDate: "2030-02-01" }] };
      expect((await call(cookie, "POST", `/api/projects/${pid}/phases/schedule`, schedule)).statusCode).toBe(200);
      expect((await phaseDates())!.end_date).toBe("2030-02-01");
    }
  });

  it("is refused to an editor, a viewer and a subscriber, and nothing changes", async () => {
    for (const user of [editor, viewer, subscriber]) {
      const project = await call(user.cookie, "POST", `/api/projects/${pid}/move`, MOVE);
      expect(project.statusCode).toBe(403);
      expect((await call(user.cookie, "POST", `/api/phases/${phaseId}/move`, { startDate: "2030-01-14" })).statusCode).toBe(403);
      const schedule = { phases: [{ id: phaseId, startDate: "2030-01-14", endDate: "2030-02-01" }] };
      expect((await call(user.cookie, "POST", `/api/projects/${pid}/phases/schedule`, schedule)).statusCode).toBe(403);
      // A phase dated before the project starts would move the project's start.
      expect((await call(user.cookie, "POST", `/api/projects/${pid}/phases`, { name: "Early", startDate: "2029-12-31", endDate: "2030-01-04" })).statusCode).toBe(403);
    }
    expect((await call(editor.cookie, "POST", `/api/projects/${pid}/move`, MOVE)).json()).toMatchObject({
      error: "Only the project owner or an admin can reschedule",
    });
    expect(await dates()).toEqual({ start_date: "2030-01-07", predicted_end_date: "2030-03-29" });
    expect(await phaseDates()).toEqual({ start_date: "2030-01-07", end_date: "2030-03-29" });
    expect(await value(ctx.db`SELECT COUNT(*) FROM project_phases WHERE project_id = ${pid}`)).toBe(1);
  });

  it("lets an editor preview a move, which writes nothing", async () => {
    expect((await call(editor.cookie, "POST", `/api/projects/${pid}/move/preview`, MOVE)).statusCode).toBe(200);
    expect((await call(editor.cookie, "POST", `/api/phases/${phaseId}/move/preview`, { endDate: "2030-03-22" })).statusCode).toBe(200);
    expect(await dates()).toEqual({ start_date: "2030-01-07", predicted_end_date: "2030-03-29" });
    expect((await call(viewer.cookie, "POST", `/api/projects/${pid}/move/preview`, MOVE)).statusCode).toBe(403);
  });

  it("keeps an editor's other edits", async () => {
    expect((await call(editor.cookie, "PATCH", `/api/projects/${pid}`, { name: "Alpha 2", description: "Notes" })).statusCode).toBe(200);
    expect((await call(editor.cookie, "PATCH", `/api/phases/${phaseId}`, { name: "Build" })).statusCode).toBe(200);
    // A phase inside the project's dates moves nothing else.
    expect((await call(editor.cookie, "POST", `/api/projects/${pid}/phases`, { name: "Ship", startDate: "2030-03-04", endDate: "2030-03-08" })).statusCode).toBe(201);
    expect((await call(editor.cookie, "POST", `/api/projects/${pid}/tasks`, { phaseId, title: "Write it" })).statusCode).toBe(201);
  });

  it("still shifts a dependent project the mover can only view", async () => {
    const beta = await createProject(ctx, ctx.admin, "Beta", "2030-04-01", "2030-04-12");
    await call(ctx.admin, "POST", `/api/projects/${beta}/dependencies`, { predecessorId: pid });
    await call(ctx.admin, "POST", `/api/projects/${beta}/members`, { userId: owner.id, role: "viewer" });
    const moved = (await call(owner.cookie, "POST", `/api/projects/${pid}/move`, MOVE)).json() as MoveResultDTO;
    expect(moved.changes.map((c) => c.projectId).sort()).toEqual([pid, beta].sort());
    expect(await value(ctx.db`SELECT start_date FROM projects WHERE id = ${beta}`)).toBe("2030-04-08");
    // Undo puts both back.
    expect((await call(owner.cookie, "POST", `/api/audit/batches/${moved.batchId}/undo`)).statusCode).toBe(200);
    expect(await value(ctx.db`SELECT start_date FROM projects WHERE id = ${beta}`)).toBe("2030-04-01");
    expect((await dates())!.start_date).toBe("2030-01-07");
  });

  it("refuses to undo a move once the mover can no longer reschedule", async () => {
    const moved = (await call(projectAdmin.cookie, "POST", `/api/projects/${pid}/move`, MOVE)).json() as MoveResultDTO;
    await call(owner.cookie, "POST", `/api/projects/${pid}/members`, { userId: projectAdmin.id, role: "editor" });
    expect((await call(projectAdmin.cookie, "POST", `/api/audit/batches/${moved.batchId}/undo`)).statusCode).toBe(403);
    expect((await dates())!.start_date).toBe("2030-01-14");
  });

  it("is not needed to add a phase inside the project's dates", async () => {
    expect(await createPhase(ctx, editor.cookie, pid, "Mid", "2030-02-04", "2030-02-08")).toBeGreaterThan(0);
  });
});
