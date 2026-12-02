import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { as, callTool, createApiKey, createProject, createUser, setup, value, type TestContext } from "./helpers.js";

// Who may add a phase to a roadmap project: its owner and admins (project, workspace, Global).

type User = { cookie: string; id: number };
let ctx: TestContext;
let pid: number;
let owner: User, projectAdmin: User, workspaceAdmin: User, editor: User, viewer: User, subscriber: User;

const call = (cookie: string, method: "GET" | "POST", url: string, payload?: object) => as(ctx, cookie, { method, url, ...(payload ? { payload } : {}) });
const phaseCount = () => value<number>(ctx.db`SELECT COUNT(*) FROM project_phases WHERE project_id = ${pid}`);

beforeEach(async () => {
  ctx = await setup();
  owner = await createUser(ctx, "owner@example.com");
  projectAdmin = await createUser(ctx, "padmin@example.com");
  workspaceAdmin = await createUser(ctx, "wadmin@example.com", "workspace_admin");
  editor = await createUser(ctx, "editor@example.com");
  viewer = await createUser(ctx, "viewer@example.com");
  subscriber = await createUser(ctx, "subscriber@example.com");
  pid = await createProject(ctx, owner.cookie, "Alpha", "2030-01-07", "2030-03-29");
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

describe("adding a phase", () => {
  it("is allowed to the owner, a project admin, a workspace admin and the Global Admin, in the app and through MCP", async () => {
    for (const [i, cookie] of [owner.cookie, projectAdmin.cookie, workspaceAdmin.cookie, ctx.admin].entries()) {
      expect((await call(cookie, "POST", `/api/projects/${pid}/phases`, { name: `App ${i}` })).statusCode).toBe(201);
      const result = await callTool(ctx, await createApiKey(ctx, cookie), "create_phase", { projectId: pid, name: `MCP ${i}` });
      expect(result.isError, result.content[0]?.text).toBeFalsy();
    }
    expect(await phaseCount()).toBe(9);
  });

  it("is refused to an editor, a viewer and a subscriber, in the app and through MCP, naming the owner", async () => {
    for (const user of [editor, viewer, subscriber]) {
      const res = await call(user.cookie, "POST", `/api/projects/${pid}/phases`, { name: "Later" });
      expect(res.statusCode).toBe(403);
      const result = await callTool(ctx, await createApiKey(ctx, user.cookie), "create_phase", { projectId: pid, name: "Later" });
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toContain("Only the project's owner (owner), a project admin or a system admin can add phases");
    }
    expect((await call(editor.cookie, "POST", `/api/projects/${pid}/phases`, { name: "Later" })).json()).toMatchObject({
      error: "Only the project owner or an admin can add phases",
    });
    expect(await phaseCount()).toBe(1);
  });

  it("leaves an editor's phase and task edits alone", async () => {
    const phaseId = await value<number>(ctx.db`SELECT id FROM project_phases WHERE project_id = ${pid}`);
    expect((await as(ctx, editor.cookie, { method: "PATCH", url: `/api/phases/${phaseId}`, payload: { name: "Build", description: "Notes" } })).statusCode).toBe(200);
    expect((await call(editor.cookie, "POST", `/api/projects/${pid}/tasks`, { phaseId, title: "Write it" })).statusCode).toBe(201);
  });

  it("lets anyone add columns to their own Personal Board", async () => {
    const board = (await call(editor.cookie, "GET", "/api/personal-project")).json() as { project: { id: number } };
    expect((await call(editor.cookie, "POST", `/api/projects/${board.project.id}/phases`, { name: "Someday" })).statusCode).toBe(201);
  });
});
