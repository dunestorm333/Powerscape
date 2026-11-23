import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, SearchResultsDTO, TeamOverviewDTO } from "@powerscape/shared";
import { as, createProject, createOutsider, createUser, setup, type TestContext } from "./helpers.js";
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
async function addTask(projectId: number, phaseId: number, owner: number, title: string, status: string, reminder: string | null, parent?: number) {
  const [row] = await ctx.db<{ id: number }[]>`
    INSERT INTO tasks (project_id, phase_id, owner_id, title, status, reminder_at, parent_id)
    VALUES (${projectId}, ${phaseId}, ${owner}, ${title}, ${status}, ${reminder}, ${parent ?? null}) RETURNING id`;
  return row!.id;
}
const member = (projectId: number, userId: number) =>
  ctx.db`INSERT INTO project_members (project_id, user_id, role) VALUES (${projectId}, ${userId}, 'viewer')`;
const tag = (name: string) =>
  ctx.db`INSERT INTO tags (name, color, workspace_id) VALUES (${name}, '#112233', (SELECT id FROM workspaces ORDER BY id LIMIT 1))`;

beforeEach(async () => {
  ctx = await setup();
  ann = await createUser(ctx, "ann@example.com");
  bob = await createUser(ctx, "bob@example.com");
  cy = await createUser(ctx, "cy@example.com");
  alpha = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  beta = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
  gamma = await createProject(ctx, ctx.admin, "Gamma", "2030-01-07", "2030-03-29");
  [alphaPhase, betaPhase, gammaPhase] = [await phaseOf(alpha), await phaseOf(beta), await phaseOf(gamma)];
  await member(alpha, ann.id);
  await member(alpha, bob.id);
  await member(beta, ann.id);
  await member(gamma, cy.id);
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
    const parent = await addTask(alpha, alphaPhase, ann.id, "p", "todo", FUTURE);
    await addTask(alpha, alphaPhase, ann.id, "sub", "in_progress", null, parent); // open; sub-tasks have no reminder
    await addTask(alpha, alphaPhase, ann.id, "late", "todo", PAST); // open + overdue
    await addTask(alpha, alphaPhase, ann.id, "none", "todo", null); // no reminder is never overdue
    await addTask(alpha, alphaPhase, ann.id, "d", "done", PAST); // done is never overdue
    await addTask(beta, betaPhase, ann.id, "b1", "review", FUTURE);
    await addTask(alpha, alphaPhase, bob.id, "x", "todo", FUTURE);
    const { users } = await overview();
    const a = users.find((u) => u.userId === ann.id)!;
    expect(a).toMatchObject({ displayName: "ann", openTasks: 5, doneTasks: 1, overdueTasks: 1 });
    expect(a.openByProject).toEqual([
      { projectId: alpha, projectName: "Alpha", color: null, openTasks: 4 },
      { projectId: beta, projectName: "Beta", color: null, openTasks: 1 },
    ]);
    expect(users.find((u) => u.userId === cy.id)).toMatchObject({ openTasks: 0, doneTasks: 0, openByProject: [] });
    // ordered by open tasks desc, then name
    expect(users.map((u) => u.displayName)).toEqual(["ann", "bob", "Ada Admin", "cy"]);
  });

  it("treats a reminder later today or tomorrow as not overdue, and one earlier today as overdue", async () => {
    const now = workspaceNow("UTC");
    // Offsets of a day keep this clear of the minute boundary.
    await addTask(alpha, alphaPhase, ann.id, "tomorrow", "todo", `${addDays(workspaceToday("UTC"), 1)}T00:00`);
    await addTask(alpha, alphaPhase, ann.id, "yesterday", "todo", `${addDays(workspaceToday("UTC"), -1)}T23:59`);
    const a = (await overview()).users.find((u) => u.userId === ann.id)!;
    expect(a.overdueTasks).toBe(1);
    expect(now.length).toBe(16);
  });

  it("breaks project ties by name", async () => {
    await addTask(beta, betaPhase, ann.id, "b", "todo", FUTURE);
    await addTask(alpha, alphaPhase, ann.id, "a", "todo", FUTURE);
    const a = (await overview()).users.find((u) => u.userId === ann.id)!;
    expect(a.openByProject.map((p) => p.projectName)).toEqual(["Alpha", "Beta"]);
  });

  it("counts every project of the workspace for every member, project member or not", async () => {
    await addTask(alpha, alphaPhase, ann.id, "a", "todo", FUTURE);
    await addTask(beta, betaPhase, ann.id, "b", "todo", FUTURE);
    await addTask(gamma, gammaPhase, cy.id, "g", "todo", FUTURE);
    const bobView = (await overview(bob.cookie)).users;
    expect(bobView.find((u) => u.userId === ann.id)).toMatchObject({ openTasks: 2 });
    expect(bobView.find((u) => u.userId === cy.id)).toMatchObject({ openTasks: 1 });
    const adminView = (await overview()).users;
    expect(adminView.find((u) => u.userId === ann.id)).toMatchObject({ openTasks: 2 });
    expect(adminView.find((u) => u.userId === cy.id)).toMatchObject({ openTasks: 1 });
  });

  it("counts subscribers' projects as accessible", async () => {
    await addTask(gamma, gammaPhase, cy.id, "g", "todo", FUTURE);
    await ctx.db.unsafe("INSERT INTO subscribers (project_id, user_id, subscriber_role) VALUES ($1, $2, 'reviewer')", [gamma, bob.id]);
    expect((await overview(bob.cookie)).users.find((u) => u.userId === cy.id)).toMatchObject({ openTasks: 1 });
  });

  it("omits deactivated users and archived projects", async () => {
    await addTask(alpha, alphaPhase, bob.id, "a", "todo", FUTURE);
    await addTask(beta, betaPhase, ann.id, "b", "todo", FUTURE);
    await ctx.db.unsafe("UPDATE users SET is_active = false WHERE id = $1", [bob.id]);
    await ctx.db.unsafe("UPDATE projects SET status = 'archived' WHERE id = $1", [beta]);
    const { users } = await overview();
    expect(users.find((u) => u.userId === bob.id)).toBeUndefined();
    expect(users.find((u) => u.userId === ann.id)).toMatchObject({ openTasks: 0, openByProject: [] });
  });
});

describe("search", () => {
  it("returns empty groups for blank queries", async () => {
    await addTask(alpha, alphaPhase, ann.id, "Alpha thing", "todo", FUTURE);
    const empty = { tasks: [], tags: [], projects: [], phases: [], members: [] };
    expect(await find(ctx.admin, "")).toEqual(empty);
    expect(await find(ctx.admin, "   ")).toEqual(empty);
    expect((await ctx.app.inject({ method: "GET", url: "/api/search", headers: { cookie: ctx.admin } })).json()).toEqual(empty);
  });

  it("matches each group case-insensitively and trims the query", async () => {
    const t = await addTask(alpha, alphaPhase, ann.id, "Write ALPHA docs", "review", FUTURE);
    await tag("Alphabet");
    const res = await find(ann.cookie, "  alph ");
    expect(res.tasks).toEqual([
      {
        id: t,
        title: "Write ALPHA docs",
        status: "review",
        priority: null,
        reminderAt: FUTURE,
        projectId: alpha,
        projectName: "Alpha",
        phaseId: alphaPhase,
        phaseName: expect.any(String),
        isPersonal: false,
        isBacklog: false,
        isTeamBoard: false,
      },
    ]);
    expect(res.tags).toMatchObject([{ name: "Alphabet", color: "#112233" }]);
    expect(res.projects).toMatchObject([{ id: alpha, name: "Alpha" }]);
    const phaseName = (await get<PhaseListDTO>(ctx.admin, `/api/projects/${alpha}/phases`)).phases[0]!.name;
    expect((await find(ann.cookie, phaseName.toUpperCase())).phases).toMatchObject([
      { id: alphaPhase, projectId: alpha, projectName: "Alpha" },
      { id: betaPhase, projectId: beta, projectName: "Beta" },
      { id: gammaPhase, projectId: gamma, projectName: "Gamma" },
    ]);
  });

  it("escapes LIKE wildcards", async () => {
    await addTask(alpha, alphaPhase, ann.id, "100% done", "todo", FUTURE);
    await addTask(alpha, alphaPhase, ann.id, "plain", "todo", FUTURE);
    await addTask(alpha, alphaPhase, ann.id, "a_b", "todo", FUTURE);
    await addTask(alpha, alphaPhase, ann.id, "axb", "todo", FUTURE);
    await addTask(alpha, alphaPhase, ann.id, "back\\slash", "todo", FUTURE);
    const titles = async (q: string) => (await find(ann.cookie, q)).tasks.map((t) => t.title);
    expect(await titles("%")).toEqual(["100% done"]);
    expect(await titles("_")).toEqual(["a_b"]);
    expect(await titles("a_b")).toEqual(["a_b"]);
    expect(await titles("\\")).toEqual(["back\\slash"]);
  });

  it("limits to 8 per group, prefix matches first then alphabetical", async () => {
    for (const n of ["zeta fix", "Fix one", "alpha fix", "fix two", "b fix"]) await addTask(alpha, alphaPhase, ann.id, n, "todo", FUTURE);
    for (let i = 0; i < 6; i++) await addTask(alpha, alphaPhase, ann.id, `m fix ${i}`, "todo", FUTURE);
    const { tasks } = await find(ann.cookie, "fix");
    expect(tasks).toHaveLength(8);
    expect(tasks.slice(0, 2).map((t) => t.title)).toEqual(["Fix one", "fix two"]);
    expect(tasks[2]!.title).toBe("alpha fix");
  });

  it("finds every project of the workspace, hides it from anyone outside, and hides archived projects", async () => {
    await addTask(gamma, gammaPhase, cy.id, "gamma task", "todo", FUTURE);
    await addTask(beta, betaPhase, ann.id, "beta task", "todo", FUTURE);
    // Ann isn't on Gamma, but is in its workspace.
    expect((await find(ann.cookie, "gamma")).tasks).toHaveLength(1);
    expect((await find(ann.cookie, "gamma")).projects).toHaveLength(1);
    const out = await createOutsider(ctx, "out@example.com");
    expect((await find(out.cookie, "gamma")).tasks).toEqual([]);
    expect((await find(out.cookie, "gamma")).projects).toEqual([]);
    expect((await find(out.cookie, "gamma")).phases).toEqual([]);
    expect((await find(ctx.admin, "gamma")).tasks).toHaveLength(1);
    await ctx.db.unsafe("UPDATE projects SET status = 'archived' WHERE id = $1", [beta]);
    expect((await find(ann.cookie, "beta")).tasks).toEqual([]);
    expect((await find(ann.cookie, "beta")).projects).toEqual([]);
  });

  it("narrows to open or complete tasks, projects and phases, leaving out tags and members", async () => {
    const open = await addTask(alpha, alphaPhase, ann.id, "Ship open", "review", FUTURE);
    const done = await addTask(alpha, alphaPhase, ann.id, "Ship done", "done", FUTURE);
    const doneSub = await addTask(alpha, alphaPhase, ann.id, "Ship sub", "done", null, open);
    await addTask(beta, betaPhase, ann.id, "Beta only", "done", FUTURE);
    await tag("Shipping");
    await ctx.db.unsafe("UPDATE projects SET status = 'completed' WHERE id = $1", [beta]);
    const withCompletion = (q: string, completion: string, extra = "") =>
      get<SearchResultsDTO>(ann.cookie, `/api/search?q=${encodeURIComponent(q)}&completion=${completion}${extra}`);

    const openHits = await withCompletion("ship", "open");
    expect(openHits.tasks.map((t) => t.id)).toEqual([open]);
    expect(openHits.tags).toEqual([]);
    expect(openHits.members).toEqual([]);
    const doneHits = await withCompletion("ship", "complete");
    expect(doneHits.tasks.map((t) => t.id).sort()).toEqual([done, doneSub].sort());
    expect(doneHits.tags).toEqual([]);
    // Without the filter both show, with the tag.
    expect((await find(ann.cookie, "ship")).tasks).toHaveLength(3);
    expect((await find(ann.cookie, "ship")).tags).toHaveLength(1);
    // An unknown value is ignored.
    expect((await withCompletion("ship", "bogus")).tasks).toHaveLength(3);

    // Projects: completed counts as complete; planning and active as open.
    expect((await withCompletion("", "complete", "&kinds=projects")).projects.map((p) => p.id)).toEqual([beta]);
    expect((await withCompletion("", "open", "&kinds=projects")).projects.map((p) => p.id)).toEqual([alpha, gamma]);

    // Phases: complete once they have tasks and all are done; Alpha's has an open one, Gamma's none.
    const phaseName = (await get<PhaseListDTO>(ctx.admin, `/api/projects/${alpha}/phases`)).phases[0]!.name;
    expect((await withCompletion(phaseName, "complete")).phases.map((p) => p.id)).toEqual([betaPhase]);
    expect((await withCompletion(phaseName, "open")).phases.map((p) => p.id)).toEqual([alphaPhase, gammaPhase]);

    // With an empty query the filter alone lists matching tasks.
    expect((await withCompletion("", "complete")).tasks.map((t) => t.title).sort()).toEqual(["Beta only", "Ship done", "Ship sub"]);
  });

  it("shows tags to everyone", async () => {
    await tag("urgent");
    expect((await find(cy.cookie, "URG")).tags).toHaveLength(1);
  });
});
