import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, SearchResultsDTO, TeamOverviewDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";
import { addDays } from "@powerscape/shared";
import { workspaceNow, workspaceToday } from "../src/services/workspaceTime.js";

const PAST = "2000-01-01T09:00";
const FUTURE = "2999-01-01T09:00";

let ctx: TestContext;
type U = { cookie: string; id: number };
let ann: U, bob: U, cy: U;
let alpha: number, beta: number, gamma: number;
let alphaPhase: number, betaPhase: number, gammaPhase: number;

const get = async <T>(cookie: string, url: string) => (await as(ctx, cookie, { method: "GET", url })).json() as T;
const overview = (cookie = ctx.admin) => get<TeamOverviewDTO>(cookie, "/api/overview/team");
const find = (cookie: string, q: string) => get<SearchResultsDTO>(cookie, `/api/search?q=${encodeURIComponent(q)}`);

async function phaseOf(projectId: number) {
  return ((await get<PhaseListDTO>(ctx.admin, `/api/projects/${projectId}/phases`)).phases[0]!).id;
}
function addTask(projectId: number, phaseId: number, owner: number, title: string, status: string, reminder: string | null, parent?: number) {
  return Number(
    ctx.db
      .prepare(
        `INSERT INTO tasks (project_id, phase_id, owner_id, title, status, reminder_at, parent_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(projectId, phaseId, owner, title, status, reminder, parent ?? null).lastInsertRowid,
  );
}
const member = (projectId: number, userId: number) =>
  ctx.db.prepare("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'viewer')").run(projectId, userId);
const tag = (name: string) =>
  ctx.db.prepare("INSERT INTO tags (name, color) VALUES (?, '#112233')").run(name);

beforeEach(async () => {
  ctx = await setup();
  ann = await createUser(ctx, "ann@example.com");
  bob = await createUser(ctx, "bob@example.com");
  cy = await createUser(ctx, "cy@example.com");
  alpha = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  beta = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
  gamma = await createProject(ctx, ctx.admin, "Gamma", "2030-01-07", "2030-03-29");
  [alphaPhase, betaPhase, gammaPhase] = [await phaseOf(alpha), await phaseOf(beta), await phaseOf(gamma)];
  member(alpha, ann.id);
  member(alpha, bob.id);
  member(beta, ann.id);
  member(gamma, cy.id);
});
afterEach(async () => {
  await ctx.app.close();
});

describe("team overview", () => {
  it("requires sign-in", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/overview/team" })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "GET", url: "/api/search?q=a" })).statusCode).toBe(401);
  });

  it("counts open, done and overdue (reminder reached) per user, with sub-tasks, and lists idle users", async () => {
    const parent = addTask(alpha, alphaPhase, ann.id, "p", "todo", FUTURE);
    addTask(alpha, alphaPhase, ann.id, "sub", "in_progress", null, parent); // open; sub-tasks have no reminder
    addTask(alpha, alphaPhase, ann.id, "late", "todo", PAST); // open + overdue
    addTask(alpha, alphaPhase, ann.id, "none", "todo", null); // no reminder is never overdue
    addTask(alpha, alphaPhase, ann.id, "d", "done", PAST); // done is never overdue
    addTask(beta, betaPhase, ann.id, "b1", "review", FUTURE);
    addTask(alpha, alphaPhase, bob.id, "x", "todo", FUTURE);
    const { users } = await overview();
    const a = users.find((u) => u.userId === ann.id)!;
    expect(a).toMatchObject({ displayName: "ann", openTasks: 5, doneTasks: 1, overdueTasks: 1 });
    expect(a.openByProject).toEqual([
      { projectId: alpha, projectName: "Alpha", colorTag: expect.any(String), openTasks: 4 },
      { projectId: beta, projectName: "Beta", colorTag: expect.any(String), openTasks: 1 },
    ]);
    expect(users.find((u) => u.userId === cy.id)).toMatchObject({ openTasks: 0, doneTasks: 0, openByProject: [] });
    // ordered by open tasks desc, then name
    expect(users.map((u) => u.displayName)).toEqual(["ann", "bob", "Ada Admin", "cy"]);
  });

  it("treats a reminder later today or tomorrow as not overdue, and one earlier today as overdue", async () => {
    const now = workspaceNow();
    // Offsets of a day keep this clear of the minute boundary.
    addTask(alpha, alphaPhase, ann.id, "tomorrow", "todo", `${addDays(workspaceToday(), 1)}T00:00`);
    addTask(alpha, alphaPhase, ann.id, "yesterday", "todo", `${addDays(workspaceToday(), -1)}T23:59`);
    const a = (await overview()).users.find((u) => u.userId === ann.id)!;
    expect(a.overdueTasks).toBe(1);
    expect(now.length).toBe(16);
  });

  it("breaks project ties by name", async () => {
    addTask(beta, betaPhase, ann.id, "b", "todo", FUTURE);
    addTask(alpha, alphaPhase, ann.id, "a", "todo", FUTURE);
    const a = (await overview()).users.find((u) => u.userId === ann.id)!;
    expect(a.openByProject.map((p) => p.projectName)).toEqual(["Alpha", "Beta"]);
  });

  it("only counts projects the viewer can access; admins see all", async () => {
    addTask(alpha, alphaPhase, ann.id, "a", "todo", FUTURE);
    addTask(beta, betaPhase, ann.id, "b", "todo", FUTURE);
    addTask(gamma, gammaPhase, cy.id, "g", "todo", FUTURE);
    const bobView = (await overview(bob.cookie)).users;
    expect(bobView.find((u) => u.userId === ann.id)).toMatchObject({ openTasks: 1 });
    expect(bobView.find((u) => u.userId === cy.id)).toMatchObject({ openTasks: 0 });
    const adminView = (await overview()).users;
    expect(adminView.find((u) => u.userId === ann.id)).toMatchObject({ openTasks: 2 });
    expect(adminView.find((u) => u.userId === cy.id)).toMatchObject({ openTasks: 1 });
  });

  it("counts subscribers' projects as accessible", async () => {
    addTask(gamma, gammaPhase, cy.id, "g", "todo", FUTURE);
    ctx.db.prepare("INSERT INTO subscribers (project_id, user_id, subscriber_role) VALUES (?, ?, 'reviewer')").run(gamma, bob.id);
    expect((await overview(bob.cookie)).users.find((u) => u.userId === cy.id)).toMatchObject({ openTasks: 1 });
  });

  it("omits deactivated users and archived projects", async () => {
    addTask(alpha, alphaPhase, bob.id, "a", "todo", FUTURE);
    addTask(beta, betaPhase, ann.id, "b", "todo", FUTURE);
    ctx.db.prepare("UPDATE users SET is_active = 0 WHERE id = ?").run(bob.id);
    ctx.db.prepare("UPDATE projects SET status = 'archived' WHERE id = ?").run(beta);
    const { users } = await overview();
    expect(users.find((u) => u.userId === bob.id)).toBeUndefined();
    expect(users.find((u) => u.userId === ann.id)).toMatchObject({ openTasks: 0, openByProject: [] });
  });
});

describe("search", () => {
  it("returns empty groups for blank queries", async () => {
    addTask(alpha, alphaPhase, ann.id, "Alpha thing", "todo", FUTURE);
    const empty = { tasks: [], tags: [], projects: [], phases: [], members: [] };
    expect(await find(ctx.admin, "")).toEqual(empty);
    expect(await find(ctx.admin, "   ")).toEqual(empty);
    expect((await ctx.app.inject({ method: "GET", url: "/api/search", headers: { cookie: ctx.admin } })).json()).toEqual(empty);
  });

  it("matches each group case-insensitively and trims the query", async () => {
    const t = addTask(alpha, alphaPhase, ann.id, "Write ALPHA docs", "review", FUTURE);
    tag("Alphabet");
    const res = await find(ann.cookie, "  alph ");
    expect(res.tasks).toEqual([
      {
        id: t,
        title: "Write ALPHA docs",
        status: "review",
        reminderAt: FUTURE,
        projectId: alpha,
        projectName: "Alpha",
        phaseId: alphaPhase,
        phaseName: expect.any(String),
        isPersonal: false,
        isBacklog: false,
      },
    ]);
    expect(res.tags).toMatchObject([{ name: "Alphabet", color: "#112233" }]);
    expect(res.projects).toMatchObject([{ id: alpha, name: "Alpha" }]);
    const phaseName = (await get<PhaseListDTO>(ctx.admin, `/api/projects/${alpha}/phases`)).phases[0]!.name;
    expect((await find(ann.cookie, phaseName.toUpperCase())).phases).toMatchObject([
      { id: alphaPhase, projectId: alpha, projectName: "Alpha" },
      { id: betaPhase, projectId: beta, projectName: "Beta" },
    ]);
  });

  it("escapes LIKE wildcards", async () => {
    addTask(alpha, alphaPhase, ann.id, "100% done", "todo", FUTURE);
    addTask(alpha, alphaPhase, ann.id, "plain", "todo", FUTURE);
    addTask(alpha, alphaPhase, ann.id, "a_b", "todo", FUTURE);
    addTask(alpha, alphaPhase, ann.id, "axb", "todo", FUTURE);
    addTask(alpha, alphaPhase, ann.id, "back\\slash", "todo", FUTURE);
    const titles = async (q: string) => (await find(ann.cookie, q)).tasks.map((t) => t.title);
    expect(await titles("%")).toEqual(["100% done"]);
    expect(await titles("_")).toEqual(["a_b"]);
    expect(await titles("a_b")).toEqual(["a_b"]);
    expect(await titles("\\")).toEqual(["back\\slash"]);
  });

  it("limits to 8 per group, prefix matches first then alphabetical", async () => {
    for (const n of ["zeta fix", "Fix one", "alpha fix", "fix two", "b fix"]) addTask(alpha, alphaPhase, ann.id, n, "todo", FUTURE);
    for (let i = 0; i < 6; i++) addTask(alpha, alphaPhase, ann.id, `m fix ${i}`, "todo", FUTURE);
    const { tasks } = await find(ann.cookie, "fix");
    expect(tasks).toHaveLength(8);
    expect(tasks.slice(0, 2).map((t) => t.title)).toEqual(["Fix one", "fix two"]);
    expect(tasks[2]!.title).toBe("alpha fix");
  });

  it("hides inaccessible projects and archived projects", async () => {
    addTask(gamma, gammaPhase, cy.id, "secret gamma task", "todo", FUTURE);
    addTask(beta, betaPhase, ann.id, "beta task", "todo", FUTURE);
    expect((await find(ann.cookie, "gamma")).tasks).toEqual([]);
    expect((await find(ann.cookie, "gamma")).projects).toEqual([]);
    expect((await find(ann.cookie, "gamma")).phases).toEqual([]);
    expect((await find(cy.cookie, "gamma")).projects).toHaveLength(1);
    expect((await find(ctx.admin, "gamma")).tasks).toHaveLength(1);
    ctx.db.prepare("UPDATE projects SET status = 'archived' WHERE id = ?").run(beta);
    expect((await find(ann.cookie, "beta")).tasks).toEqual([]);
    expect((await find(ann.cookie, "beta")).projects).toEqual([]);
  });

  it("shows tags to everyone", async () => {
    tag("urgent");
    expect((await find(cy.cookie, "URG")).tags).toHaveLength(1);
  });
});
