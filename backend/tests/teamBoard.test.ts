/**
 * The Team board: a workspace's shared, hidden project. Every member of the workspace edits it, it
 * never shows on the roadmap, and its phases are undated columns like My board's.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, ProjectDetailDTO, ProjectListDTO, TaskDTO } from "@powerscape/shared";
import { as, column, createPhase, createProject, createUser, setup, type TestContext } from "./helpers.js";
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
    expect((column2.json() as { startDate: string | null }).startDate).toBeNull();
  });

  it("is not a roadmap project: it can't be scheduled or linked", async () => {
    const { project } = await board(ann.cookie);
    const phase = await firstPhase(ann.cookie, project.id);
    const move = await req(ctx.admin, "POST", `/api/phases/${phase.id}/move`, { startDate: "2030-01-28", endDate: "2030-02-01" });
    expect(move.statusCode).toBe(400);
  });

  it("is a search scope of its own, and is part of All but not of the Roadmap", async () => {
    const { project } = await board(ann.cookie);
    const phase = await firstPhase(ann.cookie, project.id);
    await req(ann.cookie, "POST", `/api/projects/${project.id}/tasks`, { phaseId: phase.id, title: "Zebra offsite", ownerId: ann.id });
    const find = async (cookie: string, scope: string) =>
      ((await req(cookie, "GET", `/api/search?q=zebra&scope=${scope}`)).json() as { tasks: { title: string; isTeamBoard: boolean }[] }).tasks;
    expect(await find(bob.cookie, "team-board")).toMatchObject([{ title: "Zebra offsite", isTeamBoard: true }]);
    expect(await find(bob.cookie, "all")).toHaveLength(1);
    expect(await find(bob.cookie, "roadmap")).toEqual([]);
    expect(await find(bob.cookie, "backlog")).toEqual([]);
  });

  it("has phases that are always unscheduled, including the first", async () => {
    const { project } = await board(ann.cookie);
    expect(await firstPhase(ann.cookie, project.id)).toMatchObject({ startDate: null, endDate: null, escalation: "on_track" });
    const added = await req(bob.cookie, "POST", `/api/projects/${project.id}/phases`, { name: "Doing" });
    expect(added.json()).toMatchObject({ startDate: null, endDate: null });
  });

  it("wears the colour the workspace's admins choose in Settings, and only they can change it", async () => {
    const before = await board(ann.cookie);
    expect(before.project.color).toBe("#6366f1");
    expect((await req(ann.cookie, "PATCH", "/api/workspace/settings", { teamBoardColor: "#10b981" })).statusCode).toBe(403);
    const changed = await req(ctx.admin, "PATCH", "/api/workspace/settings", { teamBoardColor: "#10B981" });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({ teamBoardColor: "#10b981" });
    expect((await board(bob.cookie)).project.color).toBe("#10b981");
    expect((await req(ctx.admin, "PATCH", "/api/workspace/settings", { teamBoardColor: "green" })).statusCode).toBe(400);
  });

  it("upgrades a Team board whose phases had a placeholder start", async () => {
    const { project } = await board(ann.cookie);
    await ctx.db`UPDATE project_phases SET start_date = '2000-01-01' WHERE project_id = ${project.id}`;
    await ctx.db`DELETE FROM schema_migrations WHERE name >= '024'`;

    await migrate(ctx.db);

    expect(await column(ctx.db`SELECT start_date FROM project_phases WHERE project_id = ${project.id}`)).toEqual([null]);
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

  describe("moving tasks", () => {
    type Moved = TaskDTO & { batchId: string };
    const mkTask = async (cookie: string, projectId: number, phaseId: number, extra: object = {}) => {
      const res = await req(cookie, "POST", `/api/projects/${projectId}/tasks`, { phaseId, title: "Move me", ...extra });
      return (res.json() as { task: TaskDTO }).task;
    };

    it("takes a roadmap task with its sub-tasks, keeping its owner, and undoes in one step", async () => {
      const alpha = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
      await req(ctx.admin, "POST", `/api/projects/${alpha}/members`, { userId: bob.id, role: "editor" });
      const phase = await createPhase(ctx, ctx.admin, alpha, "Build", "2030-01-07", "2030-01-18");
      const task = await mkTask(ctx.admin, alpha, phase, { ownerId: bob.id });
      const sub = await mkTask(ctx.admin, alpha, phase, { parentId: task.id, ownerId: bob.id });
      const { project } = await board(ann.cookie);

      const moved = await req(ctx.admin, "POST", `/api/tasks/${task.id}/move-to-team-board`, {});
      expect(moved.statusCode).toBe(200);
      expect(moved.json()).toMatchObject({ projectId: project.id, ownerId: bob.id });
      const onBoard = (await req(ann.cookie, "GET", `/api/projects/${project.id}/tasks`)).json() as TaskDTO[];
      expect(onBoard.map((t) => t.id).sort()).toEqual([task.id, sub.id].sort());

      expect((await req(ctx.admin, "POST", `/api/audit/batches/${(moved.json() as Moved).batchId}/undo`)).statusCode).toBe(200);
      expect(await column(ctx.db`SELECT project_id FROM tasks WHERE id = ${task.id}`)).toEqual([alpha]);
    });

    it("hands an unowned backlog task to whoever moves it, and refuses a task already there", async () => {
      const created = await req(ann.cookie, "POST", "/api/backlog/tasks", { title: "Idea" });
      const idea = created.json() as TaskDTO;
      const moved = await req(bob.cookie, "POST", `/api/tasks/${idea.id}/move-to-team-board`, {});
      expect(moved.statusCode).toBe(200);
      expect((moved.json() as TaskDTO).ownerId).toBe(bob.id);
      expect((await req(bob.cookie, "POST", `/api/tasks/${idea.id}/move-to-team-board`, {})).statusCode).toBe(400);
    });

    it("sends a Team board task on to the roadmap, My board or the backlog", async () => {
      const alpha = await createProject(ctx, ann.cookie, "Alpha", "2030-01-07", "2030-03-29");
      const phase = await createPhase(ctx, ann.cookie, alpha, "Build", "2030-01-07", "2030-01-18");
      const { project } = await board(ann.cookie);
      const general = (await firstPhase(ann.cookie, project.id)).id;
      const toRoadmap = await mkTask(ann.cookie, project.id, general, { ownerId: ann.id });
      expect((await req(ann.cookie, "POST", `/api/tasks/${toRoadmap.id}/move-to-roadmap`, { projectId: alpha, phaseId: phase })).statusCode).toBe(200);
      const toMine = await mkTask(ann.cookie, project.id, general, { ownerId: ann.id });
      expect((await req(ann.cookie, "POST", `/api/tasks/${toMine.id}/move-to-board`, {})).statusCode).toBe(200);
      const toBacklog = await mkTask(ann.cookie, project.id, general, { ownerId: ann.id });
      expect((await req(ann.cookie, "POST", `/api/tasks/${toBacklog.id}/move-to-backlog`, {})).statusCode).toBe(200);
    });
  });
});
