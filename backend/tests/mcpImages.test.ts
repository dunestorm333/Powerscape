import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ImageUploadDTO, PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { MAX_INLINE_IMAGE_BYTES } from "../src/mcp/imageTools.js";
import { as, callTool, createApiKey, createProject, createOutsider, setup, toolOk, type TestContext } from "./helpers.js";

let ctx: TestContext;
let pid: number;
let phaseId: number;
let adminKey: string;

// A real 1x1 PNG, so the server's own type sniffing accepts it.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  phaseId = ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}/phases` })).json() as PhaseListDTO).phases[0]!.id;
  adminKey = await createApiKey(ctx, ctx.admin);
});
afterEach(async () => {
  await ctx.app.close();
});

async function mkTask(extra: Record<string, unknown> = {}): Promise<TaskDTO> {
  const res = await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/tasks`, payload: { phaseId, title: "Fix the chart", ...extra } });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as { task: TaskDTO }).task;
}

async function upload(task: TaskDTO, bytes: Buffer, name: string): Promise<ImageUploadDTO> {
  const res = await as(ctx, ctx.admin, {
    method: "POST",
    url: `/api/tasks/${task.id}/images?name=${encodeURIComponent(name)}`,
    payload: bytes,
    headers: { "content-type": "application/octet-stream" },
  });
  if (res.statusCode !== 201) throw new Error(res.body);
  return res.json() as ImageUploadDTO;
}

async function describeTask(task: TaskDTO, description: string): Promise<void> {
  const res = await as(ctx, ctx.admin, { method: "PATCH", url: `/api/tasks/${task.id}`, payload: { description } });
  if (res.statusCode >= 300) throw new Error(res.body);
}

describe("get_task_images", () => {
  it("returns the description's images as image content, sub-tasks' after the parent's", async () => {
    const task = await mkTask();
    const sub = await mkTask({ parentId: task.id, title: "Sub" });
    const a = await upload(task, PNG, "before.png");
    const b = await upload(task, PNG, "after.png");
    const c = await upload(sub, PNG, "sub.png");
    await describeTask(task, `Broken:\n![before.png](${a.url})\nFixed:\n![after.png](${b.url})\nAgain ![before.png](${a.url})`);
    await describeTask(sub, `![sub.png](${c.url})`);

    const result = await callTool(ctx, adminKey, "get_task_images", { taskId: task.id });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ taskId: task.id, total: 3, nextOffset: null });
    expect(result.structuredContent.images.map((i: { fileName: string }) => i.fileName)).toEqual(["before.png", "after.png", "sub.png"]);
    expect(result.structuredContent.images[2]).toMatchObject({ taskId: sub.id, included: true, mimeType: "image/png" });

    const images = (result.content as unknown as { type: string; data?: string; mimeType?: string }[]).filter((c) => c.type === "image");
    expect(images).toHaveLength(3);
    expect(images[0]).toEqual({ type: "image", data: PNG.toString("base64"), mimeType: "image/png" });
  });

  it("leaves sub-tasks out on request and pages with limit and offset", async () => {
    const task = await mkTask();
    const sub = await mkTask({ parentId: task.id, title: "Sub" });
    const imgs = [];
    for (const name of ["1.png", "2.png", "3.png"]) imgs.push(await upload(task, PNG, name));
    await describeTask(task, imgs.map((i) => `![x](${i.url})`).join("\n"));
    await describeTask(sub, `![x](${(await upload(sub, PNG, "sub.png")).url})`);

    expect((await toolOk(ctx, adminKey, "get_task_images", { taskId: task.id, includeSubtasks: false })).total).toBe(3);
    const first = await toolOk(ctx, adminKey, "get_task_images", { taskId: task.id, limit: 2 });
    expect(first).toMatchObject({ total: 4, nextOffset: 2 });
    const second = await toolOk(ctx, adminKey, "get_task_images", { taskId: task.id, limit: 2, offset: first.nextOffset });
    expect(second.nextOffset).toBeNull();
    expect(second.images.map((i: { index: number; fileName: string }) => [i.index, i.fileName])).toEqual([
      [3, "3.png"],
      [4, "sub.png"],
    ]);
  });

  it("lists a missing or oversized image without sending it", async () => {
    const task = await mkTask();
    const big = await upload(task, Buffer.concat([PNG, Buffer.alloc(MAX_INLINE_IMAGE_BYTES)]), "huge.png");
    await describeTask(task, `![huge](${big.url}) ![gone](/api/images/00000000-0000-0000-0000-000000000000.png)`);

    const result = await callTool(ctx, adminKey, "get_task_images", { taskId: task.id });
    expect(result.content.some((c: { type: string }) => c.type === "image")).toBe(false);
    expect(result.structuredContent.images).toMatchObject([
      { fileName: "huge.png", included: false, reason: "Too large to return inline" },
      { url: "/api/images/00000000-0000-0000-0000-000000000000.png", included: false, reason: "Image not found" },
    ]);
  });

  it("says so when there are no images", async () => {
    const task = await mkTask();
    const result = await callTool(ctx, adminKey, "get_task_images", { taskId: task.id });
    expect(result.structuredContent).toMatchObject({ total: 0, images: [] });
    expect(result.content[0]!.text).toBe("This task's description has no images.");
  });

  it("works with a read-only key and refuses people outside the project", async () => {
    const task = await mkTask();
    const img = await upload(task, PNG, "shot.png");
    await describeTask(task, `![shot](${img.url})`);

    const readOnly = await createApiKey(ctx, ctx.admin, { readOnly: true });
    expect((await toolOk(ctx, readOnly, "get_task_images", { taskId: task.id })).total).toBe(1);

    const outsider = await createOutsider(ctx, "outsider@example.com");
    const result = await callTool(ctx, await createApiKey(ctx, outsider.cookie), "get_task_images", { taskId: task.id });
    expect(result.isError).toBe(true);
    expect(result.content.some((c: { type: string }) => c.type === "image")).toBe(false);
  });
});
