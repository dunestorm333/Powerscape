import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ActivityPageDTO, PhaseListDTO, SearchResultsDTO, TaskDTO } from "@powerscape/shared";
import { as, callTool, createApiKey, createProject, setup, toolOk, type TestContext } from "./helpers.js";

// Task priority: top-level tasks only, set through the REST API and the MCP tools, filtered in search.

let ctx: TestContext;
let pid: number;
let phaseId: number;
let key: string;

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  phaseId = (await list()).phases[0]!.id;
  key = await createApiKey(ctx, ctx.admin);
});
afterEach(async () => {
  await ctx.app.close();
});

const req = (method: "GET" | "POST" | "PATCH", url: string, payload?: object) =>
  as(ctx, ctx.admin, { method, url, ...(payload === undefined ? {} : { payload }) });
const list = async () => (await req("GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO;
const get = async (id: number) => (await list()).tasks.find((t) => t.id === id)!;

async function mk(extra: Record<string, unknown> = {}): Promise<TaskDTO> {
  const res = await req("POST", `/api/projects/${pid}/tasks`, { phaseId, title: "T", ...extra });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as { task: TaskDTO }).task;
}

describe("task priority", () => {
  it("is none by default, and can be set on create, changed and cleared", async () => {
    expect((await mk()).priority).toBeNull();
    const t = await mk({ priority: "high" });
    expect(t.priority).toBe("high");
    expect((await req("PATCH", `/api/tasks/${t.id}`, { priority: "low" })).statusCode).toBe(200);
    expect((await get(t.id)).priority).toBe("low");
    expect((await req("PATCH", `/api/tasks/${t.id}`, { priority: null })).statusCode).toBe(200);
    expect((await get(t.id)).priority).toBeNull();
  });

  it("rejects an unknown level", async () => {
    const t = await mk();
    expect((await req("PATCH", `/api/tasks/${t.id}`, { priority: "urgent" })).statusCode).toBe(400);
  });

  it("is refused on sub-tasks", async () => {
    const parent = await mk({ title: "P" });
    const res = await req("POST", `/api/projects/${pid}/tasks`, { phaseId, parentId: parent.id, title: "S", priority: "high" });
    expect(res.statusCode).toBe(400);
    const sub = await mk({ parentId: parent.id, title: "S" });
    expect((await req("PATCH", `/api/tasks/${sub.id}`, { priority: "medium" })).statusCode).toBe(400);
    // Clearing it (null) is harmless.
    expect((await req("PATCH", `/api/tasks/${sub.id}`, { priority: null })).statusCode).toBe(200);
  });

  it("is cleared when a task is nested, and a promoted sub-task starts with none", async () => {
    const parent = await mk({ title: "P" });
    const t = await mk({ title: "B", priority: "high" });
    const nested = await req("POST", `/api/tasks/${t.id}/nest`, { parentId: parent.id });
    expect(nested.statusCode).toBe(200);
    expect((nested.json() as { task: TaskDTO }).task.priority).toBeNull();
    const [row] = await ctx.db<{ priority: string | null }[]>`SELECT priority FROM tasks WHERE id = ${t.id}`;
    expect(row!.priority).toBeNull();
    const promoted = await req("POST", `/api/tasks/${t.id}/promote`, {});
    expect((promoted.json() as { task: TaskDTO }).task.priority).toBeNull();
  });

  it("comes back with undo, and a duplicate keeps it", async () => {
    const t = await mk({ priority: "medium" });
    const res = await req("PATCH", `/api/tasks/${t.id}`, { priority: "high" });
    const { batchId } = res.json() as { batchId: string };
    expect((await req("POST", `/api/audit/batches/${batchId}/undo`, {})).statusCode).toBe(200);
    expect((await get(t.id)).priority).toBe("medium");
    const copy = (await req("POST", `/api/tasks/${t.id}/duplicate`, {})).json() as { task: TaskDTO };
    expect(copy.task.priority).toBe("medium");
  });

  it("shows in the task's activity", async () => {
    const t = await mk();
    await req("PATCH", `/api/tasks/${t.id}`, { priority: "high" });
    const page = (await req("GET", `/api/tasks/${t.id}/activity`)).json() as ActivityPageDTO;
    expect(page.entries.flatMap((e) => e.changes)).toContainEqual({ type: "priority", from: null, to: "high" });
  });

  it("filters search results by priority, a sub-task going by its parent's", async () => {
    const high = await mk({ title: "needle high", priority: "high" });
    await mk({ title: "needle low", priority: "low" });
    await mk({ title: "needle none" });
    const sub = await mk({ title: "needle sub", parentId: high.id });
    const search = async (q: string) => ((await req("GET", `/api/search?${q}`)).json() as SearchResultsDTO).tasks;
    expect((await search("q=needle&priorities=high")).map((t) => t.id).sort()).toEqual([high.id, sub.id].sort());
    expect((await search("q=needle&priorities=high,low")).map((t) => t.title).sort()).toEqual(["needle high", "needle low", "needle sub"]);
    // With no query the priority alone lists the matching tasks.
    expect((await search("q=&priorities=low")).map((t) => t.title)).toEqual(["needle low"]);
    const hit = (await search("q=needle%20high")).find((t) => t.id === high.id);
    expect(hit?.priority).toBe("high");
    // Unknown levels are ignored.
    expect((await search("q=needle&priorities=urgent")).length).toBe(4);
  });
});

describe("task priority through MCP", () => {
  it("is set by create_task and update_task, and read back by get_task", async () => {
    const created = await toolOk(ctx, key, "create_task", { projectId: pid, phaseId, title: "From MCP", priority: "medium" });
    expect(created.task.priority).toBe("medium");
    const id = created.task.id as number;
    await toolOk(ctx, key, "update_task", { taskId: id, priority: "high" });
    expect((await toolOk(ctx, key, "get_task", { taskId: id })).task.priority).toBe("high");
    await toolOk(ctx, key, "update_task", { taskId: id, priority: null });
    expect((await toolOk(ctx, key, "get_task", { taskId: id })).task.priority).toBeNull();
  });

  it("sets it on many tasks with create_tasks and update_tasks", async () => {
    const r = await toolOk(ctx, key, "create_tasks", {
      projectId: pid,
      tasks: [
        { phaseId, title: "A", priority: "low" },
        { phaseId, title: "B" },
      ],
    });
    expect(r.tasks.map((t: { priority: string | null }) => t.priority)).toEqual(["low", null]);
    const ids = r.tasks.map((t: { id: number }) => t.id);
    const u = await toolOk(ctx, key, "update_tasks", { taskIds: ids, changes: { priority: "high" } });
    expect(u.tasks.map((t: { priority: string | null }) => t.priority)).toEqual(["high", "high"]);
  });

  it("refuses it on a sub-task", async () => {
    const parent = await mk({ title: "P" });
    const result = await callTool(ctx, key, "create_task", { projectId: pid, phaseId, parentId: parent.id, title: "S", priority: "high" });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("Sub-tasks don't have a priority");
  });

  it("filters list_tasks and search by priority, compact lists showing it when set", async () => {
    const high = await mk({ title: "needle high", priority: "high" });
    await mk({ title: "needle none" });
    const listed = await toolOk(ctx, key, "list_tasks", { projectId: pid, priority: ["high"] });
    expect(listed.tasks.map((t: { id: number }) => t.id)).toEqual([high.id]);
    expect(listed.tasks[0].priority).toBe("high");
    const compact = await toolOk(ctx, key, "list_tasks", { projectId: pid, compact: true });
    const byTitle = new Map(compact.tasks.map((t: { title: string; priority?: string }) => [t.title, t.priority]));
    expect(byTitle.get("needle high")).toBe("high");
    expect(byTitle.get("needle none")).toBeUndefined();
    const found = await toolOk<SearchResultsDTO>(ctx, key, "search", { query: "needle", priorities: ["high"] });
    expect(found.tasks.map((t) => t.id)).toEqual([high.id]);
    expect(found.tasks[0]!.priority).toBe("high");
  });
});
