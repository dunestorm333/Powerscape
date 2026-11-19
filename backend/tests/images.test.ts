import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ImageUploadDTO, PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { as, createProject, createOutsider, createUser, setup, type TestContext } from "./helpers.js";

type User = { cookie: string; id: number };

let ctx: TestContext;
let editor: User;
let viewer: User;
let outsider: User;
let pid: number;
let phaseId: number;

beforeEach(async () => {
  ctx = await setup();
  editor = await createUser(ctx, "editor@example.com");
  viewer = await createUser(ctx, "viewer@example.com");
  outsider = await createOutsider(ctx, "outsider@example.com");
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: editor.id, role: "editor" } });
  await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: viewer.id, role: "viewer" } });
  phaseId = ((await list()).phases[0])!.id;
});
afterEach(async () => {
  await ctx.app.close();
});

const req = (method: "GET" | "POST", url: string, payload?: object | Buffer, cookie = ctx.admin) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload }) });
const list = async () => (await req("GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO;

async function mk(): Promise<TaskDTO> {
  const res = await req("POST", `/api/projects/${pid}/tasks`, { phaseId, title: "Call bank" });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as { task: TaskDTO }).task;
}

const upload = (task: TaskDTO, payload: Buffer, cookie = editor.cookie, name = "shot.png") =>
  as(ctx, cookie, { method: "POST", url: `/api/tasks/${task.id}/images?name=${encodeURIComponent(name)}`, payload, headers: { "content-type": "application/octet-stream" } });

// A real 1x1 PNG, so the server's own type sniffing accepts it.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

describe("uploading an image into a description", () => {
  it("stores it and serves the same bytes back to a member", async () => {
    const task = await mk();
    const res = await upload(task, PNG);
    expect(res.statusCode).toBe(201);
    const image = res.json() as ImageUploadDTO;
    expect(image.url).toMatch(/^\/api\/images\/[0-9a-f-]+\.png$/);
    expect(image).toMatchObject({ fileName: "shot.png", mimeType: "image/png", byteSize: PNG.length });

    const served = await as(ctx, ctx.admin, { method: "GET", url: image.url });
    expect(served.statusCode).toBe(200);
    expect(served.headers["content-type"]).toContain("image/png");
    expect(Buffer.compare(served.rawPayload as Buffer, PNG)).toBe(0);
  });

  it("records the task and project it belongs to", async () => {
    const task = await mk();
    const image = ((await upload(task, PNG)).json() as ImageUploadDTO);
    const row = (await ctx.db`SELECT project_id, task_id FROM attachments WHERE id = ${image.id}`)[0];
    expect(row).toMatchObject({ project_id: pid, task_id: task.id });
  });

  it("any member may view it, but a viewer cannot upload", async () => {
    const task = await mk();
    const image = ((await upload(task, PNG)).json() as ImageUploadDTO);
    expect((await as(ctx, viewer.cookie, { method: "GET", url: image.url })).statusCode).toBe(200);

    const denied = await upload(task, PNG, viewer.cookie);
    expect(denied.statusCode).toBe(403);
  });

  it("keeps images from people who aren't members of the project", async () => {
    const task = await mk();
    const image = ((await upload(task, PNG)).json() as ImageUploadDTO);
    // Non-members get a 404 rather than a 403, so project membership isn't leaked.
    expect((await as(ctx, outsider.cookie, { method: "GET", url: image.url })).statusCode).toBe(404);
    expect((await as(ctx, "", { method: "GET", url: image.url })).statusCode).toBe(401);
  });

  it("rejects bytes that are not a PNG, JPEG, GIF or WebP", async () => {
    const task = await mk();
    const res = await upload(task, Buffer.from("not an image at all"), editor.cookie, "notes.txt");
    expect(res.statusCode).toBe(400);
  });

  it("rejects an image larger than 10 MB", async () => {
    const task = await mk();
    const big = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024 + 1)]);
    expect((await upload(task, big)).statusCode).toBe(400);
  });

  it("answers 404 for an unknown image key", async () => {
    expect((await as(ctx, ctx.admin, { method: "GET", url: "/api/images/nope.png" })).statusCode).toBe(404);
  });
});
