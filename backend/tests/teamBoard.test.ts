/**
 * The Unscheduled board: a workspace's shared, hidden project. Every member of the workspace edits it, it
 * never shows on the roadmap, and its phases are undated columns like My board's.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, ProjectDetailDTO, ProjectListDTO, TaskDTO } from "@powerscape/shared";
import { addUnscheduledPhase, as, column, createPhase, createProject, createUser, setup, type TestContext } from "./helpers.js";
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

describe("Unscheduled", () => {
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
    expect(before.project.color).toBe("#10b981");
    expect((await req(ann.cookie, "PATCH", "/api/workspace/settings", { teamBoardColor: "#10b981" })).statusCode).toBe(403);
    const changed = await req(ctx.admin, "PATCH", "/api/workspace/settings", { teamBoardColor: "#10B981" });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({ teamBoardColor: "#10b981" });
    expect((await board(bob.cookie)).project.color).toBe("#10b981");
    expect((await req(ctx.admin, "PATCH", "/api/workspace/settings", { teamBoardColor: "green" })).statusCode).toBe(400);
  });

  it("upgrades an Unscheduled board whose phases had a placeholder start", async () => {
    const { project } = await board(ann.cookie);
    await ctx.db`UPDATE project_phases SET start_date = '2000-01-01' WHERE project_id = ${project.id}`;
    await ctx.db`DELETE FROM schema_migrations WHERE name >= '024'`;

    await migrate(ctx.db);

    expect(await column(ctx.db`SELECT start_date FROM project_phases WHERE project_id = ${project.id}`)).toEqual([null]);
  });

  it("upgrades a database that has no Unscheduled column", async () => {
    await board(ann.cookie);
    await ctx.db`DELETE FROM projects WHERE is_team_board`;
    await ctx.db`ALTER TABLE projects DROP CONSTRAINT projects_team_board_kind`;
    await ctx.db`DROP INDEX idx_projects_team_board`;
    await ctx.db`ALTER TABLE projects DROP COLUMN is_team_board`;
    await ctx.db`DELETE FROM schema_migrations WHERE name >= '023'`;

    await migrate(ctx.db);

    expect((await board(ann.cookie)).project.name).toBe("Unscheduled");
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

    it("sends an Unscheduled board task on to the roadmap, My board or the backlog", async () => {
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

describe("Unscheduled columns from projects", () => {
  type Listed = PhaseListDTO["phases"][number];
  const list = async (cookie: string) => {
    const { project } = await board(cookie);
    return { boardId: project.id, ...((await req(cookie, "GET", `/api/projects/${project.id}/phases`)).json() as PhaseListDTO) };
  };
  const names = (phases: Listed[]) => phases.map((p) => `${p.name}@${p.board?.project?.name ?? "board"}`);
  const addTask = async (cookie: string, projectId: number, phaseId: number, title: string, extra: Record<string, unknown> = {}) => {
    const res = await req(cookie, "POST", `/api/projects/${projectId}/tasks`, { title, phaseId, ownerId: ann.id, ...extra });
    if (res.statusCode !== 201) throw new Error(res.body);
    return (res.json() as { task: TaskDTO }).task;
  };
  /** Ann's project with a scheduled phase and an unscheduled "Later" holding a task and its sub-task. */
  async function annsProject() {
    const pid = await createProject(ctx, ann.cookie, "Apollo", "2030-01-07", "2030-03-29");
    const now = await createPhase(ctx, ann.cookie, pid, "Now", "2030-01-07", "2030-01-25");
    const later = await addUnscheduledPhase(ctx, ann.cookie, pid, "Later");
    await addTask(ann.cookie, pid, now, "Scheduled work");
    const card = await addTask(ann.cookie, pid, later, "Someday");
    await addTask(ann.cookie, pid, later, "A step", { parentId: card.id });
    return { pid, now, later, card };
  }

  it("gathers every project's unscheduled phases, whole, after the board's own, until they are scheduled", async () => {
    const { pid, later } = await annsProject();
    const shown = await list(ann.cookie);
    expect(names(shown.phases)).toEqual(["General@board", "Later@Apollo"]);
    expect(shown.tasks.map((t) => t.title).sort()).toEqual(["A step", "Someday"]);
    expect(shown.dependencies).toEqual([]);
    expect(shown.phases[1]!.board).toMatchObject({ project: { id: pid, name: "Apollo" }, canEdit: true });

    // Scheduling the phase in its project takes it off the board.
    const move = await req(ann.cookie, "POST", `/api/phases/${later}/move`, { startDate: "2030-01-28", endDate: "2030-02-08" });
    expect(move.statusCode).toBe(200);
    expect(names((await list(ann.cookie)).phases)).toEqual(["General@board"]);
  });

  it("follows each project's rules: a member who can't edit the project reads its columns only", async () => {
    const { card } = await annsProject();
    const shown = await list(bob.cookie);
    expect(shown.phases.map((p) => p.board?.canEdit)).toEqual([true, false]);
    expect((await req(bob.cookie, "PATCH", `/api/tasks/${card.id}`, { title: "Mine now" })).statusCode).toBe(403);
  });

  it("moves a task with its sub-tasks between projects' phases, checking both sides, and undoes it", async () => {
    const { pid, now, later, card } = await annsProject();
    const general = (await list(ann.cookie)).phases[0]!;
    const toBoard = await req(ann.cookie, "POST", `/api/tasks/${card.id}/team-board-move`, { phaseId: general.id, orderIndex: 0 });
    expect(toBoard.statusCode).toBe(200);
    const moved = toBoard.json() as TaskDTO & { batchId: string };
    expect(moved).toMatchObject({ projectId: general.projectId, phaseId: general.id });
    expect(await column(ctx.db`SELECT project_id FROM tasks WHERE parent_id = ${card.id}`)).toEqual([general.projectId]);

    // Not into a scheduled phase, which isn't on the board, and not by someone who can't edit the project.
    expect((await req(ann.cookie, "POST", `/api/tasks/${card.id}/team-board-move`, { phaseId: now })).statusCode).toBe(400);
    expect((await req(bob.cookie, "POST", `/api/tasks/${card.id}/team-board-move`, { phaseId: later })).statusCode).toBe(403);

    expect((await req(ann.cookie, "POST", `/api/audit/batches/${moved.batchId}/undo`)).statusCode).toBe(200);
    expect(await column(ctx.db`SELECT DISTINCT project_id FROM tasks WHERE id = ${card.id} OR parent_id = ${card.id}`)).toEqual([pid]);
  });

  it("links one of the board's own phases to a project: it becomes the project's last phase and stays on the board", async () => {
    const { pid } = await annsProject();
    const { boardId } = await list(ann.cookie);
    const ideas = (await req(bob.cookie, "POST", `/api/projects/${boardId}/phases`, { name: "Ideas" })).json() as { id: number };
    const task = await addTask(bob.cookie, boardId, ideas.id, "Moon base");

    // Adding a phase to a project is its owner's and admins' call.
    expect((await req(bob.cookie, "POST", `/api/phases/${ideas.id}/link`, { projectId: pid })).statusCode).toBe(403);
    const linked = await req(ann.cookie, "POST", `/api/phases/${ideas.id}/link`, { projectId: pid });
    expect(linked.statusCode).toBe(200);
    const last = await column(ctx.db`SELECT MAX(order_index)::int FROM project_phases WHERE project_id = ${pid}`);
    expect(linked.json()).toMatchObject({ projectId: pid, orderIndex: last[0], startDate: null });
    expect(await column(ctx.db`SELECT project_id FROM tasks WHERE id = ${task.id}`)).toEqual([pid]);
    expect(names((await list(ann.cookie)).phases)).toEqual(["General@board", "Later@Apollo", "Ideas@Apollo"]);
    // Once linked it is the project's: it can't be linked again.
    expect((await req(ann.cookie, "POST", `/api/phases/${ideas.id}/link`, { projectId: pid })).statusCode).toBe(400);

    const undone = await req(ann.cookie, "POST", `/api/audit/batches/${(linked.json() as { batchId: string }).batchId}/undo`);
    expect(undone.statusCode, undone.body).toBe(200);
    expect(names((await list(ann.cookie)).phases)).toEqual(["General@board", "Ideas@board", "Later@Apollo"]);
  });

  it("links a phase into its project at a chosen place, before another phase", async () => {
    const { pid, later } = await annsProject();
    const { boardId } = await list(ann.cookie);
    const ideas = (await req(ann.cookie, "POST", `/api/projects/${boardId}/phases`, { name: "Ideas" })).json() as { id: number };
    const linked = await req(ann.cookie, "POST", `/api/phases/${ideas.id}/link`, { projectId: pid, beforePhaseId: later });
    expect(linked.statusCode).toBe(200);
    expect(names((await list(ann.cookie)).phases)).toEqual(["General@board", "Ideas@Apollo", "Later@Apollo"]);
    // Not before a phase of another project.
    const other = (await req(ann.cookie, "POST", `/api/projects/${boardId}/phases`, { name: "Elsewhere" })).json() as { id: number };
    expect((await req(ann.cookie, "POST", `/api/phases/${other.id}/link`, { projectId: pid, beforePhaseId: other.id })).statusCode).toBe(400);
  });

  it("takes a project's unscheduled phase back to the board with its tasks, dropping its links, and undoes it", async () => {
    const { pid, now, later, card } = await annsProject();
    const { boardId, phases } = await list(ann.cookie);
    expect((await req(ann.cookie, "POST", `/api/phases/${later}/dependencies`, { predecessorId: now })).statusCode).toBe(201);

    // The project's owner and admins only, and not a scheduled phase.
    expect((await req(bob.cookie, "POST", `/api/phases/${later}/unlink`, {})).statusCode).toBe(403);
    expect((await req(ann.cookie, "POST", `/api/phases/${now}/unlink`, {})).statusCode).toBe(400);

    const unlinked = await req(ann.cookie, "POST", `/api/phases/${later}/unlink`, { beforePhaseId: phases[0]!.id });
    expect(unlinked.statusCode, unlinked.body).toBe(200);
    expect(names((await list(ann.cookie)).phases)).toEqual(["Later@board", "General@board"]);
    expect(await column(ctx.db`SELECT DISTINCT project_id FROM tasks WHERE id = ${card.id} OR parent_id = ${card.id}`)).toEqual([boardId]);
    expect(await column(ctx.db`SELECT COUNT(*)::int FROM phase_dependencies WHERE target_phase_id = ${later}`)).toEqual([0]);

    const undone = await req(ann.cookie, "POST", `/api/audit/batches/${(unlinked.json() as { batchId: string }).batchId}/undo`);
    expect(undone.statusCode, undone.body).toBe(200);
    expect(names((await list(ann.cookie)).phases)).toEqual(["General@board", "Later@Apollo"]);
    expect(await column(ctx.db`SELECT COUNT(*)::int FROM phase_dependencies WHERE target_phase_id = ${later}`)).toEqual([1]);
    expect(await column(ctx.db`SELECT project_id FROM tasks WHERE id = ${card.id}`)).toEqual([pid]);
  });

  it("can take a project's only phase, leaving the project with none, which still loads", async () => {
    const pid = await createProject(ctx, ann.cookie, "Solo", "2030-01-07", "2030-03-29");
    const only = await column(ctx.db`SELECT id FROM project_phases WHERE project_id = ${pid}`);
    await ctx.db`UPDATE project_phases SET start_date = NULL, end_date = NULL WHERE project_id = ${pid}`;
    expect((await req(ann.cookie, "POST", `/api/phases/${only[0]}/unlink`, {})).statusCode).toBe(200);
    const left = await req(ann.cookie, "GET", `/api/projects/${pid}/phases`);
    expect(left.statusCode).toBe(200);
    expect((left.json() as PhaseListDTO).phases).toEqual([]);
    expect((await req(ann.cookie, "GET", `/api/projects/${pid}`)).statusCode).toBe(200);
    expect((await req(ann.cookie, "GET", "/api/projects")).statusCode).toBe(200);
  });

  it("lets a project's last phase be deleted, but keeps a column on My board", async () => {
    const pid = await createProject(ctx, ann.cookie, "Solo", "2030-01-07", "2030-03-29");
    const only = await column(ctx.db`SELECT id FROM project_phases WHERE project_id = ${pid}`);
    expect((await as(ctx, ann.cookie, { method: "DELETE", url: `/api/phases/${only[0]}` })).statusCode).toBe(200);
    expect(await column(ctx.db`SELECT COUNT(*)::int FROM project_phases WHERE project_id = ${pid}`)).toEqual([0]);
    const mine = (await req(ann.cookie, "GET", "/api/personal-project")).json() as ProjectDetailDTO;
    const columns = await column(ctx.db`SELECT id FROM project_phases WHERE project_id = ${mine.project.id}`);
    expect(columns).toHaveLength(1);
    expect((await as(ctx, ann.cookie, { method: "DELETE", url: `/api/phases/${columns[0]}` })).statusCode).toBe(409);
  });

  it("deletes a phase and archives its tasks into another phase of the project, undoably", async () => {
    const { pid, later, card } = await annsProject();
    const del = (cookie: string, id: number, query: string) => as(ctx, cookie, { method: "DELETE", url: `/api/phases/${id}?${query}` });
    // Without a choice it is refused, and a member who can't edit the project can't do either.
    expect((await del(ann.cookie, later, "")).statusCode).toBe(409);
    expect((await del(bob.cookie, later, "archiveTasks=1")).statusCode).toBe(403);

    const deleted = await del(ann.cookie, later, "archiveTasks=1");
    expect(deleted.statusCode, deleted.body).toBe(200);
    const kept = await ctx.db<{ archived: boolean; project_id: number; phase_id: number }[]>`
      SELECT archived_at IS NOT NULL AS archived, project_id, phase_id FROM tasks WHERE id = ${card.id} OR parent_id = ${card.id}`;
    expect(kept.every((t) => t.archived && t.project_id === pid && t.phase_id !== later)).toBe(true);
    expect(await column(ctx.db`SELECT COUNT(*)::int FROM project_phases WHERE id = ${later}`)).toEqual([0]);

    const undone = await req(ann.cookie, "POST", `/api/audit/batches/${(deleted.json() as { batchId: string }).batchId}/undo`);
    expect(undone.statusCode, undone.body).toBe(200);
    expect(await column(ctx.db`SELECT DISTINCT phase_id FROM tasks WHERE (id = ${card.id} OR parent_id = ${card.id}) AND archived_at IS NULL`)).toEqual([later]);
  });

  it("keeps the archived tasks of a project's only phase in the backlog", async () => {
    const pid = await createProject(ctx, ann.cookie, "Solo", "2030-01-07", "2030-03-29");
    const [only] = await column<number>(ctx.db`SELECT id FROM project_phases WHERE project_id = ${pid}`);
    const task = await addTask(ann.cookie, pid, only!, "Leftover");
    const deleted = await as(ctx, ann.cookie, { method: "DELETE", url: `/api/phases/${only}?archiveTasks=1` });
    expect(deleted.statusCode, deleted.body).toBe(200);
    expect(await column(ctx.db`SELECT p.is_backlog FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ${task.id} AND t.archived_at IS NOT NULL`)).toEqual([true]);
  });

  it("gets a new General column when a task arrives after every own column was linked", async () => {
    const pid = await createProject(ctx, ann.cookie, "Apollo", "2030-01-07", "2030-03-29");
    const { boardId, phases } = await list(ann.cookie);
    expect((await req(ann.cookie, "POST", `/api/phases/${phases[0]!.id}/link`, { projectId: pid })).statusCode).toBe(200);
    const roadmapPhase = await createPhase(ctx, ann.cookie, pid, "Now", "2030-01-07", "2030-01-25");
    const task = await addTask(ann.cookie, pid, roadmapPhase, "Travel");
    expect((await req(ann.cookie, "POST", `/api/tasks/${task.id}/move-to-team-board`, {})).statusCode).toBe(200);
    expect(await column(ctx.db`SELECT name FROM project_phases WHERE project_id = ${boardId}`)).toEqual(["General"]);
  });
});
