import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";

let ctx: TestContext;
let pid: number;
let phaseId: number;
let ann: { cookie: string; id: number };
let ben: { cookie: string; id: number };
let outsider: { cookie: string; id: number };
let adminId: number;

beforeEach(async () => {
  ctx = await setup();
  adminId = (await ctx.db<{ id: number }[]>`SELECT id FROM users WHERE email = 'admin@example.com'`)[0]!.id;
  ann = await createUser(ctx, "ann@example.com");
  ben = await createUser(ctx, "ben@example.com");
  outsider = await createUser(ctx, "outsider@example.com");
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  phaseId = ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}/phases` })).json() as PhaseListDTO).phases[0]!.id;
  for (const u of [ann, ben]) await call("POST", `/api/projects/${pid}/members`, { userId: u.id, role: "editor" });
});
afterEach(async () => {
  await ctx.app.close();
});

const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
  as(ctx, ctx.admin, { method, url, ...(payload ? { payload } : {}) });

const owners = async () => (await ctx.db<{ title: string; owner_id: number }[]>`SELECT title, owner_id FROM tasks WHERE project_id = ${pid} ORDER BY id`).map((t) => [t.title, t.owner_id]);

async function task(title: string, ownerId: number) {
  const res = await call("POST", `/api/projects/${pid}/tasks`, { phaseId, title, ownerId });
  expect(res.statusCode).toBe(201);
}

describe("removing a member", () => {
  it("leaves their tasks with them by default", async () => {
    await task("One", ann.id);
    expect((await call("DELETE", `/api/projects/${pid}/members/${ann.id}`)).statusCode).toBe(200);
    expect(await owners()).toEqual([["One", ann.id]]);
  });

  it("hands their tasks to another member first when asked, and tells the new owner", async () => {
    await task("One", ann.id);
    await task("Two", ann.id);
    await task("Mine", ben.id);
    const delegated = async () => (await ctx.db`SELECT 1 FROM notifications WHERE user_id = ${ben.id} AND type = 'task_delegated'`).length;
    const before = await delegated();
    const res = await call("DELETE", `/api/projects/${pid}/members/${ann.id}?reassignTo=${ben.id}`);
    expect(res.statusCode).toBe(200);
    expect(await owners()).toEqual([["One", ben.id], ["Two", ben.id], ["Mine", ben.id]]);
    expect(await ctx.db`SELECT 1 FROM project_members WHERE project_id = ${pid} AND user_id = ${ann.id}`).toHaveLength(0);
    expect(await delegated()).toBe(before + 2);
  });

  it("refuses a target who is the removed member or not on the project, and changes nothing", async () => {
    await task("One", ann.id);
    expect((await call("DELETE", `/api/projects/${pid}/members/${ann.id}?reassignTo=${ann.id}`)).statusCode).toBe(400);
    expect((await call("DELETE", `/api/projects/${pid}/members/${ann.id}?reassignTo=${outsider.id}`)).statusCode).toBe(400);
    expect(await owners()).toEqual([["One", ann.id]]);
    expect(await ctx.db`SELECT 1 FROM project_members WHERE project_id = ${pid} AND user_id = ${ann.id}`).toHaveLength(1);
  });

  it("needs a project admin, and never removes the owner", async () => {
    expect((await as(ctx, ben.cookie, { method: "DELETE", url: `/api/projects/${pid}/members/${ann.id}?reassignTo=${ben.id}` })).statusCode).toBe(403);
    expect((await call("DELETE", `/api/projects/${pid}/members/${adminId}?reassignTo=${ann.id}`)).statusCode).toBe(409);
  });
});
