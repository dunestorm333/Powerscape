/**
 * The Team board: a workspace's shared, hidden project. Every member of the workspace edits it, it
 * never shows on the roadmap, and its phases are undated columns like My board's.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, ProjectDetailDTO, ProjectListDTO, TaskDTO } from "@powerscape/shared";
import { as, column, createUser, setup, type TestContext } from "./helpers.js";
import { migrate } from "../src/db/postgres.js";

let ctx: TestContext;
let ann: { cookie: string; id: number };
let bob: { cookie: string; id: number };

beforeEach(async () => {
  ctx = await setup();
  ann = await createUser(ctx, "ann@example.com");
  bob = await createUser(ctx, "bob@example.com");
});
afterEach(async () => {
  await ctx.app.close();
});

const req = (cookie: string, method: "GET" | "POST" | "PATCH", url: string, payload?: unknown) =>
  as(ctx, cookie, { method, url, payload: payload as never });
const board = async (cookie: string) => (await req(cookie, "GET", "/api/team-board")).json() as ProjectDetailDTO;
const firstPhase = async (cookie: string, projectId: number) =>
  ((await req(cookie, "GET", `/api/projects/${projectId}/phases`)).json() as PhaseListDTO).phases[0]!;

describe("Team board", () => {
  it("is created once per workspace, with a General phase and the members as its members", async () => {
    const a = await board(ann.cookie);
    const b = await board(bob.cookie);
    expect(b.project.id).toBe(a.project.id);
    expect((await firstPhase(ann.cookie, a.project.id)).name).toBe("General");
    expect(a.members.map((m) => m.displayName)).toEqual(expect.arrayContaining(["ann", "bob"]));
    expect(a.project.myRole).toBe("editor");
    expect(await column(ctx.db`SELECT COUNT(*)::int AS n FROM projects WHERE is_team_board`)).toEqual([1]);
  });

  it("stays off the roadmap project list", async () => {
    const { project } = await board(ann.cookie);
    for (const cookie of [ann.cookie, ctx.admin]) {
      const list = (await req(cookie, "GET", "/api/projects")).json() as ProjectListDTO;
      expect(list.projects.map((p) => p.id)).not.toContain(project.id);
    }
  });

  it("lets any member add, edit and reassign tasks and add columns, without being a project member", async () => {
    const { project } = await board(ann.cookie);
    const phase = await firstPhase(ann.cookie, project.id);
    const created = await req(ann.cookie, "POST", `/api/projects/${project.id}/tasks`, { title: "Plan the offsite", phaseId: phase.id, ownerId: ann.id });
    expect(created.statusCode).toBe(201);
    const task = (created.json() as { task: TaskDTO }).task;
    // Another member edits it and hands it to themselves.
    const edited = await req(bob.cookie, "PATCH", `/api/tasks/${task.id}`, { title: "Plan the offsite (venue)", ownerId: bob.id });
    expect(edited.statusCode).toBe(200);
    expect((edited.json() as { task: TaskDTO }).task.ownerId).toBe(bob.id);
    const column2 = await req(bob.cookie, "POST", `/api/projects/${project.id}/phases`, { name: "Doing" });
    expect(column2.statusCode).toBe(201);
    expect((column2.json() as { startDate: string | null }).startDate).toBe("2000-01-01");
  });

  it("is not a roadmap project: it can't be scheduled or linked", async () => {
    const { project } = await board(ann.cookie);
    const phase = await firstPhase(ann.cookie, project.id);
    const move = await req(ctx.admin, "POST", `/api/phases/${phase.id}/move`, { startDate: "2030-01-28", endDate: "2030-02-01" });
    expect(move.statusCode).toBe(400);
  });

  it("upgrades a database that has no Team board column", async () => {
    await board(ann.cookie);
    await ctx.db`DELETE FROM projects WHERE is_team_board`;
    await ctx.db`ALTER TABLE projects DROP CONSTRAINT projects_team_board_kind`;
    await ctx.db`DROP INDEX idx_projects_team_board`;
    await ctx.db`ALTER TABLE projects DROP COLUMN is_team_board`;
    await ctx.db`DELETE FROM schema_migrations WHERE name >= '023'`;

    await migrate(ctx.db);

    expect((await board(ann.cookie)).project.name).toBe("Team board");
    // Running it again on the upgraded database changes nothing.
    await ctx.db`DELETE FROM schema_migrations WHERE name >= '023'`;
    await migrate(ctx.db);
    expect((await req(bob.cookie, "GET", "/api/team-board")).statusCode).toBe(200);
  });
});
