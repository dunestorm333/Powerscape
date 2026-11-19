import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, SearchResultsDTO, TaskDTO } from "@powerscape/shared";
import { SUBTASK_TAGS } from "../src/services/tagService.js";
import { as, callTool, createApiKey, createProject, setup, toolOk, value, type TestContext } from "./helpers.js";

// Tags belong to top-level tasks: sub-tasks are matched through their parent's. MCP clients reuse
// a workspace's tags by name and create new ones only when asked.

let ctx: TestContext;
let pid: number;
let general: number;
let key: string;

const req = (method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
  as(ctx, ctx.admin, { method, url, ...(payload === undefined ? {} : { payload }) });

async function mk(extra: Record<string, unknown> = {}): Promise<TaskDTO> {
  const res = await req("POST", `/api/projects/${pid}/tasks`, { phaseId: general, title: "T", ...extra });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as { task: TaskDTO }).task;
}
const mkTag = async (name: string) => ((await req("POST", "/api/tags", { name, color: "#112233" })).json() as { id: number }).id;
const tagsOf = async (taskId: number) => (await ctx.db<{ tag_id: number }[]>`SELECT tag_id FROM task_tags WHERE task_id = ${taskId} ORDER BY tag_id`).map((r) => r.tag_id);

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  general = ((await req("GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).phases[0]!.id;
  key = await createApiKey(ctx, ctx.admin);
});
afterEach(async () => {
  await ctx.app.close();
});

describe("tags on sub-tasks", () => {
  it("are refused with a 400, through the API and MCP", async () => {
    const tag = await mkTag("bug");
    const parent = await mk();
    const sub = await mk({ parentId: parent.id });
    const res = await req("PUT", `/api/tasks/${sub.id}/tags`, { tagIds: [tag] });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: SUBTASK_TAGS });
    for (const args of [{ tagIds: [tag] }, { tags: [{ name: "bug" }] }]) {
      const result = await callTool(ctx, key, "set_task_tags", { taskId: sub.id, ...args });
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toContain(SUBTASK_TAGS);
    }
    const created = await callTool(ctx, key, "create_task", { projectId: pid, phaseId: general, parentId: parent.id, title: "S", tags: [{ name: "bug" }] });
    expect(created.isError).toBe(true);
    expect(await tagsOf(sub.id)).toEqual([]);
    expect(await value(ctx.db`SELECT COUNT(*) FROM tasks WHERE title = 'S'`)).toBe(0);
  });

  it("are kept, inert, when a task becomes a sub-task, and apply again when it is promoted", async () => {
    const tag = await mkTag("bug");
    const parent = await mk({ title: "Parent" });
    const task = await mk({ title: "Child" });
    await req("PUT", `/api/tasks/${task.id}/tags`, { tagIds: [tag] });
    const nested = (await req("POST", `/api/tasks/${task.id}/nest`, { parentId: parent.id })).json() as { task: TaskDTO };
    expect(nested.task).toMatchObject({ tagIds: [], keptTagIds: [tag] });
    expect(await tagsOf(task.id)).toEqual([tag]);

    // Neither the task filter, the tag search nor the tag's task list counts a sub-task's kept tags.
    const hits = (await req("GET", `/api/search?tags=${tag}&kinds=tasks`)).json() as SearchResultsDTO;
    expect(hits.tasks).toEqual([]);
    const tags = (await req("GET", `/api/search?q=bug&kinds=tags&scope=roadmap`)).json() as SearchResultsDTO;
    expect(tags.tags).toEqual([]);
    expect((await req("GET", `/api/tags/${tag}/tasks`)).json()).toEqual([]);

    // Tags still can't be set on a sub-task.
    expect((await req("PUT", `/api/tasks/${task.id}/tags`, { tagIds: [tag] })).statusCode).toBe(400);

    const promoted = (await req("POST", `/api/tasks/${task.id}/promote`, {})).json() as { task: TaskDTO };
    expect(promoted.task).toMatchObject({ tagIds: [tag], keptTagIds: [] });
    const after = (await req("GET", `/api/search?tags=${tag}&kinds=tasks`)).json() as SearchResultsDTO;
    expect(after.tasks.map((t) => t.id)).toEqual([task.id]);
  });

  it("are matched through the parent's tags in search", async () => {
    const tag = await mkTag("bug");
    const parent = await mk({ title: "Parent" });
    const sub = await mk({ parentId: parent.id, title: "Child" });
    await req("PUT", `/api/tasks/${parent.id}/tags`, { tagIds: [tag] });
    const hits = (await req("GET", `/api/search?tags=${tag}&kinds=tasks`)).json() as SearchResultsDTO;
    expect(hits.tasks.map((t) => t.id).sort()).toEqual([parent.id, sub.id].sort());
  });
});

describe("MCP tags by name", () => {
  it("reuse an existing tag regardless of case, create a new one when asked, and say which", async () => {
    const bug = await mkTag("bug");
    const task = await mk();
    const result = await toolOk(ctx, key, "set_task_tags", { taskId: task.id, tags: [{ name: "BUG" }, { name: "Needs design", color: "#22c55e" }] });
    const created = await value<number>(ctx.db`SELECT id FROM tags WHERE name = 'Needs design'`);
    expect(result.tags).toEqual({ reused: [{ id: bug, name: "bug" }], created: [{ id: created, name: "Needs design", color: "#22c55e" }] });
    expect(await tagsOf(task.id)).toEqual([bug, created].sort((a, b) => a - b));
    expect(await value(ctx.db`SELECT COUNT(*) FROM tags WHERE lower(name) = 'bug'`)).toBe(1);

    // Again: both exist now, so nothing is created.
    const again = await toolOk(ctx, key, "set_task_tags", { taskId: task.id, tags: [{ name: "needs DESIGN" }] });
    expect(again.tags.created).toEqual([]);
    expect(again.tags.reused).toEqual([{ id: created, name: "Needs design" }]);
    expect(await tagsOf(task.id)).toEqual([created]);
  });

  it("tag a new task with create_task", async () => {
    const bug = await mkTag("bug");
    const result = await toolOk(ctx, key, "create_task", { projectId: pid, phaseId: general, title: "Fix it", tagIds: [bug], tags: [{ name: "Urgent" }] });
    const urgent = await value<number>(ctx.db`SELECT id FROM tags WHERE name = 'Urgent'`);
    expect(result.tags).toEqual({ reused: [], created: [{ id: urgent, name: "Urgent", color: "#6366f1" }] });
    expect(await tagsOf(result.task.id)).toEqual([bug, urgent].sort((a, b) => a - b));
  });

  it("tell the client to prefer the workspace's existing tags", async () => {
    const { ALL_TOOLS } = await import("../src/mcp/tools.js");
    const { inputJsonSchema } = await import("../src/mcp/registry.js");
    for (const name of ["set_task_tags", "create_task", "create_tasks", "update_task", "update_tasks"]) {
      expect(JSON.stringify(inputJsonSchema(ALL_TOOLS.find((t) => t.name === name)!)), name).toContain("prefer existing names");
    }
  });
});
