import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO } from "@powerscape/shared";
import { as, callTool, createApiKey, createProject, createUser, setup, toolOk, type TestContext } from "./helpers.js";
import type { TaskResultDTO } from "../src/services/taskService.js";

let ctx: TestContext;
let key: string;
let alpha: number;
let phase: number;

beforeEach(async () => {
  ctx = await setup();
  key = await createApiKey(ctx, ctx.admin);
  alpha = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  phase = ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${alpha}/phases` })).json() as PhaseListDTO).phases[0]!.id;
});
afterEach(async () => {
  await ctx.app.close();
});

async function task(title: string, extra: Record<string, unknown> = {}, cookie = ctx.admin): Promise<number> {
  const res = await as(ctx, cookie, { method: "POST", url: `/api/projects/${alpha}/tasks`, payload: { phaseId: phase, title, ...extra } });
  return (res.json() as TaskResultDTO).task.id;
}

describe("moving tasks between boards through MCP", () => {
  it("takes a sub-task alone to the backlog, Personal Board and back onto the roadmap as a task of its own", async () => {
    const parent = await task("Parent");
    const sub = await task("Sub", { parentId: parent });

    const inBacklog = (await toolOk(ctx, key, "move_to_backlog", { taskId: sub })).task;
    expect(inBacklog).toMatchObject({ id: sub, parentId: null, isBacklog: true });

    const onBoard = (await toolOk(ctx, key, "move_to_my_board", { taskId: sub })).task;
    expect(onBoard).toMatchObject({ id: sub, parentId: null, isBacklog: false });
    expect((await toolOk(ctx, key, "get_my_board", {})).tasks.map((t: { id: number }) => t.id)).toContain(sub);

    const back = (await toolOk(ctx, key, "move_to_roadmap", { taskId: sub, projectId: alpha, phaseId: phase })).task;
    expect(back).toMatchObject({ id: sub, parentId: null, project: { id: alpha }, phase: { id: phase } });
  });

  it("asks first before moving another user's task", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${alpha}/members`, payload: { userId: bob.id, role: "editor" } });
    const theirs = await task("Theirs", { ownerId: bob.id });
    const res = await callTool(ctx, key, "move_to_backlog", { taskId: theirs });
    expect(res.structuredContent).toMatchObject({ approvalRequired: true });
  });
});
