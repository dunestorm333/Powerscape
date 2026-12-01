import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, ProjectDetailDTO, SearchResultsDTO, TaskDTO, WorkspaceDTO } from "@powerscape/shared";
import { as, createApiKey, createOutsider, createProject, createUser, defaultWorkspaceId, setup, toolOk, type TestContext } from "./helpers.js";

// "#<id>" in the search box jumps to that task: the server looks it up by id wherever the user can
// see it, whatever the scope or filters, and returns it as taskById ahead of the text matches.

let ctx: TestContext;
let home: number;
let pid: number;

const call = (cookie: string, method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
  as(ctx, cookie, { method, url, ...(payload ? { payload } : {}) });
const find = async (cookie: string, qs: string) => (await call(cookie, "GET", `/api/search?${qs}`)).json() as SearchResultsDTO;
const firstPhase = async (cookie: string, projectId: number) =>
  ((await call(cookie, "GET", `/api/projects/${projectId}/phases`)).json() as PhaseListDTO).phases[0]!.id;
async function addTask(cookie: string, projectId: number, title: string, extra: Record<string, unknown> = {}): Promise<TaskDTO> {
  const res = await call(cookie, "POST", `/api/projects/${projectId}/tasks`, { phaseId: await firstPhase(cookie, projectId), title, ...extra });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as { task: TaskDTO }).task;
}
const byId = (id: number, extra = "") => `q=${encodeURIComponent(`#${id}`)}${extra}`;

beforeEach(async () => {
  ctx = await setup();
  home = await defaultWorkspaceId(ctx);
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
});
afterEach(async () => {
  await ctx.app.close();
});

describe("search by #id", () => {
  it("returns the task, sub-tasks too, whatever the scope and filters, without repeating it in the text matches", async () => {
    const task = await addTask(ctx.admin, pid, "Fix the login page");
    const sub = await addTask(ctx.admin, pid, "Mention #9999 here", { parentId: task.id });
    const hit = await find(ctx.admin, byId(task.id));
    expect(hit.taskById).toMatchObject({ id: task.id, title: "Fix the login page", projectId: pid, workspaceId: home, isBacklog: false, isPersonal: false });
    expect(hit.tasks.map((t) => t.id)).not.toContain(task.id);

    expect((await find(ctx.admin, byId(sub.id))).taskById).toMatchObject({ id: sub.id, priority: null });
    // The backlog scope and a Complete filter leave an open roadmap task out of the text matches, never out of the id lookup.
    expect((await find(ctx.admin, byId(task.id, "&scope=backlog&completion=complete"))).taskById?.id).toBe(task.id);
    // "# 12" and "!#12" (the tasks prefix, sent as kinds) work; a plain number or another kind does not look up an id.
    expect((await find(ctx.admin, `q=${encodeURIComponent(`# ${task.id}`)}`)).taskById?.id).toBe(task.id);
    expect((await find(ctx.admin, byId(task.id, "&kinds=tasks"))).taskById?.id).toBe(task.id);
    expect((await find(ctx.admin, `q=${task.id}`)).taskById ?? null).toBeNull();
    expect((await find(ctx.admin, byId(task.id, "&kinds=projects"))).taskById ?? null).toBeNull();
    // Text matches for the query itself still come back.
    expect((await find(ctx.admin, "q=%239999")).tasks.map((t) => t.id)).toEqual([sub.id]);
  });

  it("finds tasks in the user's other workspaces, with the workspace to switch to", async () => {
    const created = await call(ctx.admin, "POST", "/api/workspaces", { name: "Other" });
    const other = (created.json() as WorkspaceDTO).id;
    await call(ctx.admin, "PUT", "/api/me/workspace", { workspaceId: other });
    const otherPid = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
    const there = await addTask(ctx.admin, otherPid, "Over there");
    await call(ctx.admin, "PUT", "/api/me/workspace", { workspaceId: home });

    expect((await find(ctx.admin, byId(there.id))).taskById).toMatchObject({ id: there.id, workspaceId: other, projectId: otherPid });
    // A member of only the home workspace gets nothing for it.
    const member = await createUser(ctx, "m@example.com");
    expect((await find(member.cookie, byId(there.id))).taskById).toBeNull();
  });

  it("returns nothing for tasks the user can't see, archived tasks and ids that don't exist", async () => {
    const task = await addTask(ctx.admin, pid, "Roadmap task");
    const outsider = await createOutsider(ctx, "out@example.com");
    expect((await find(outsider.cookie, byId(task.id))).taskById).toBeNull();

    // Personal boards are private to their owner, who gets workspaceId null.
    const ann = await createUser(ctx, "ann@example.com");
    const board = (await call(ann.cookie, "GET", "/api/personal-project")).json() as ProjectDetailDTO;
    const mine = await addTask(ann.cookie, board.project.id, "My chore");
    expect((await find(ann.cookie, byId(mine.id))).taskById).toMatchObject({ id: mine.id, isPersonal: true, workspaceId: null });
    expect((await find(ctx.admin, byId(mine.id))).taskById).toBeNull();

    await ctx.db`UPDATE tasks SET archived_at = now() WHERE id = ${task.id}`;
    expect((await find(ctx.admin, byId(task.id))).taskById).toBeNull();
    expect((await find(ctx.admin, byId(2147483647))).taskById).toBeNull();
    expect((await find(ctx.admin, "q=%2399999999999")).taskById ?? null).toBeNull();
  });

  it("works through the MCP search tool", async () => {
    const task = await addTask(ctx.admin, pid, "Via MCP");
    const key = await createApiKey(ctx, ctx.admin);
    const res = await toolOk<SearchResultsDTO>(ctx, key, "search", { query: `#${task.id}` });
    expect(res.taskById).toMatchObject({ id: task.id, title: "Via MCP" });
  });
});
