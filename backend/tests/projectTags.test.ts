import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityPageDTO, ProjectDetailDTO, ProjectListDTO, ProjectTagDTO, TagDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";

/** The kinds of change announced (what other viewers refetch on), in order. */
const announced: string[] = [];
vi.mock("../src/services/changeStream.js", async (original) => {
  const real = await original<typeof import("../src/services/changeStream.js")>();
  return {
    ...real,
    announceChange: (db: Parameters<typeof real.announceChange>[0], kind: string, actor: number) => {
      announced.push(kind);
      return real.announceChange(db, kind as never, actor);
    },
  };
});

let ctx: TestContext;
let pid: number;
let editor: { cookie: string; id: number };
let viewer: { cookie: string; id: number };
let wa: { cookie: string; id: number };

beforeEach(async () => {
  ctx = await setup();
  editor = await createUser(ctx, "editor@example.com");
  viewer = await createUser(ctx, "viewer@example.com");
  wa = await createUser(ctx, "wa@example.com", "workspace_admin");
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  for (const [u, role] of [[editor, "editor"], [viewer, "viewer"]] as const) {
    const res = await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: u.id, role } });
    expect(res.statusCode).toBe(200);
  }
});
afterEach(async () => {
  await ctx.app.close();
});

const call = (cookie: string, method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT", url: string, payload?: object) =>
  as(ctx, cookie, { method, url, ...(payload ? { payload } : {}) });
const mkTag = async (name: string, color = "#6366f1", cookie = ctx.admin) =>
  (await call(cookie, "POST", "/api/project-tags", { name, color })).json() as ProjectTagDTO;
const setTags = (tagIds: number[], primaryTagId?: number | null, cookie = ctx.admin, id = pid) =>
  call(cookie, "PUT", `/api/projects/${id}/tags`, primaryTagId === undefined ? { tagIds } : { tagIds, primaryTagId });
const addTag = (tagId: number, cookie = ctx.admin) => call(cookie, "POST", `/api/projects/${pid}/tags`, { tagId });
const project = async (cookie = ctx.admin) =>
  ((await call(cookie, "GET", `/api/projects/${pid}`)).json() as ProjectDetailDTO).project;
const log = async () => (await call(ctx.admin, "GET", `/api/projects/${pid}/activity`)).json() as ActivityPageDTO;

describe("project tags", () => {
  it("are a list of their own, apart from task tags", async () => {
    const task = (await call(ctx.admin, "POST", "/api/tags", { name: "Bug", color: "#ff0000" })).json() as TagDTO;
    const proj = await mkTag("bug", "#00ff00");
    expect(proj.id).toBeGreaterThan(0);
    expect((await call(ctx.admin, "POST", "/api/project-tags", { name: "BUG", color: "#00ff00" })).statusCode).toBe(409);
    expect(((await call(ctx.admin, "GET", "/api/tags")).json() as TagDTO[]).map((t) => t.color)).toEqual(["#ff0000"]);
    expect(((await call(ctx.admin, "GET", "/api/project-tags")).json() as ProjectTagDTO[]).map((t) => t.color)).toEqual(["#00ff00"]);
    // A task tag is not a project tag, whatever its id.
    const other = await mkTag("other");
    const missing = task.id === proj.id || task.id === other.id ? 9999 : task.id;
    expect((await setTags([missing])).statusCode).toBe(400);
    expect((await call(ctx.admin, "POST", "/api/project-tags", { name: "x", color: "red" })).statusCode).toBe(400);
  });

  it("makes the first tag primary, and the project takes its colour (null when untagged)", async () => {
    const a = await mkTag("a", "#111111");
    const b = await mkTag("b", "#222222");
    expect(await project()).toMatchObject({ color: null, tagIds: [], primaryTagId: null });
    expect(((await addTag(a.id)).json())).toEqual({ tagIds: [a.id], primaryTagId: a.id });
    expect(await project()).toMatchObject({ color: "#111111", tagIds: [a.id], primaryTagId: a.id });
    // Adding again is a no-op; a second tag leaves the primary alone.
    await addTag(a.id);
    await addTag(b.id);
    expect(await project()).toMatchObject({ color: "#111111", tagIds: [a.id, b.id], primaryTagId: a.id });
    const list = (await call(ctx.admin, "GET", "/api/projects")).json() as ProjectListDTO;
    expect(list.projects[0]).toMatchObject({ color: "#111111", tagIds: [a.id, b.id], primaryTagId: a.id });
    expect(list.projects[0]).not.toHaveProperty("colorTag");
  });

  it("changes the primary tag, and promotes the earliest-added tag when it is removed", async () => {
    const [a, b, c] = [await mkTag("a", "#111111"), await mkTag("b", "#222222"), await mkTag("c", "#333333")] as const;
    await setTags([c.id, a.id, b.id]);
    expect(await project()).toMatchObject({ tagIds: [c.id, a.id, b.id], primaryTagId: c.id });
    expect((await setTags([a.id, b.id, c.id], b.id)).json()).toMatchObject({ primaryTagId: b.id });
    expect((await project()).color).toBe("#222222");
    expect((await setTags([a.id, b.id], c.id)).statusCode).toBe(400);
    // The primary stays when kept in the set; removing it promotes the earliest-added remaining tag.
    await setTags([b.id, a.id]);
    expect((await project()).primaryTagId).toBe(b.id);
    await setTags([a.id]);
    expect(await project()).toMatchObject({ tagIds: [a.id], primaryTagId: a.id, color: "#111111" });
    await setTags([]);
    expect(await project()).toMatchObject({ tagIds: [], primaryTagId: null, color: null });
  });

  it("promotes the earliest-added remaining tag when the primary tag is deleted, and drops other tags quietly", async () => {
    const [a, b, c] = [await mkTag("a", "#111111"), await mkTag("b", "#222222"), await mkTag("c", "#333333")] as const;
    await setTags([a.id]);
    await addTag(c.id);
    await addTag(b.id);
    expect((await call(ctx.admin, "DELETE", `/api/project-tags/${a.id}`)).statusCode).toBe(204);
    expect(await project()).toMatchObject({ tagIds: [c.id, b.id], primaryTagId: c.id, color: "#333333" });
    await call(ctx.admin, "DELETE", `/api/project-tags/${b.id}`);
    expect(await project()).toMatchObject({ tagIds: [c.id], primaryTagId: c.id });
    await call(ctx.admin, "DELETE", `/api/project-tags/${c.id}`);
    expect(await project()).toMatchObject({ tagIds: [], primaryTagId: null, color: null });
    expect(await ctx.db`SELECT 1 FROM project_tag_links`).toHaveLength(0);
  });

  it("needs a project admin to tag, and the creator or an admin to change a tag", async () => {
    const tag = await mkTag("a", "#111111", editor.cookie);
    expect((await addTag(tag.id, viewer.cookie)).statusCode).toBe(403);
    expect((await setTags([tag.id], undefined, viewer.cookie)).statusCode).toBe(403);
    expect((await addTag(tag.id, editor.cookie)).statusCode).toBe(403);
    expect((await setTags([tag.id], undefined, editor.cookie)).statusCode).toBe(403);
    expect((await addTag(tag.id, ctx.admin)).statusCode).toBe(200);
    // Anyone may create a tag; only its creator or an admin changes it.
    const patch = (cookie: string, payload: object) => call(cookie, "PATCH", `/api/project-tags/${tag.id}`, payload);
    expect((await patch(viewer.cookie, { name: "no" })).statusCode).toBe(403);
    expect((await call(viewer.cookie, "DELETE", `/api/project-tags/${tag.id}`)).statusCode).toBe(403);
    expect((await patch(editor.cookie, { color: "#222222" })).json()).toMatchObject({ color: "#222222" });
    expect((await patch(wa.cookie, { name: "renamed" })).json()).toMatchObject({ name: "renamed" });
    expect((await patch(ctx.admin, { name: "again" })).statusCode).toBe(200);
    expect((await call(wa.cookie, "DELETE", `/api/project-tags/${tag.id}`)).statusCode).toBe(204);
    // A Workspace Admin tags a project they aren't a member of.
    const other = await mkTag("b");
    expect((await addTag(other.id, wa.cookie)).statusCode).toBe(200);
  });

  it("announces a recolour so every viewer's project lists refresh", async () => {
    const tag = await mkTag("a", "#111111");
    await addTag(tag.id);
    announced.length = 0;
    await call(ctx.admin, "PATCH", `/api/project-tags/${tag.id}`, { color: "#999999" });
    expect(announced).toContain("project_tag");
    expect((await project()).color).toBe("#999999");
    announced.length = 0;
    await addTag((await mkTag("b")).id);
    expect(announced).toContain("project_tags");
    announced.length = 0;
    await call(ctx.admin, "DELETE", `/api/project-tags/${tag.id}`);
    expect(announced).toEqual(expect.arrayContaining(["project_tags", "project_tag"]));
  });

  it("writes tag changes to the project's activity log", async () => {
    const a = await mkTag("a", "#111111");
    const b = await mkTag("b", "#222222");
    await addTag(a.id);
    let changes = (await log()).entries[0]!.changes;
    expect(changes).toEqual([
      { type: "project_tags", added: [{ id: a.id, name: "a", color: "#111111" }], removed: [] },
      { type: "project_primary_tag", from: null, to: { id: a.id, name: "a", color: "#111111" } },
    ]);
    await setTags([a.id, b.id], b.id);
    changes = (await log()).entries[0]!.changes;
    expect(changes).toEqual([
      { type: "project_tags", added: [{ id: b.id, name: "b", color: "#222222" }], removed: [] },
      { type: "project_primary_tag", from: { id: a.id, name: "a", color: "#111111" }, to: { id: b.id, name: "b", color: "#222222" } },
    ]);
    await setTags([a.id, b.id], b.id);
    expect((await log()).entries[0]!.changes).toEqual(changes);
    await setTags([a.id], a.id);
    expect((await log()).entries[0]!.changes).toEqual([
      { type: "project_tags", added: [], removed: [{ id: b.id, name: "b", color: "#222222" }] },
      { type: "project_primary_tag", from: { id: b.id, name: "b", color: "#222222" }, to: { id: a.id, name: "a", color: "#111111" } },
    ]);
    // A deleted tag is still named in the log.
    await call(ctx.admin, "DELETE", `/api/project-tags/${a.id}`);
    expect((await log()).entries[0]!.changes).toEqual([
      { type: "project_tags", added: [], removed: [{ id: a.id, name: "a", color: "#111111" }] },
      { type: "project_primary_tag", from: { id: a.id, name: "a", color: "#111111" }, to: null },
    ]);
  });
});

describe("dropping a member on a project", () => {
  it("adds a new member and needs a project admin", async () => {
    const add = (cookie: string, userId: number, role = "editor") =>
      call(cookie, "POST", `/api/projects/${pid}/members`, { userId, role, keepExisting: true });
    const outsider = await createUser(ctx, "outsider@example.com");
    expect((await add(editor.cookie, outsider.id)).statusCode).toBe(403);
    expect((await add(ctx.admin, outsider.id)).statusCode).toBe(200);
    expect(await ctx.db`SELECT role FROM project_members WHERE project_id = ${pid} AND user_id = ${outsider.id}`).toMatchObject([{ role: "editor" }]);
  });

  it("leaves a current member or the owner as they are", async () => {
    const add = (userId: number) => call(ctx.admin, "POST", `/api/projects/${pid}/members`, { userId, role: "editor", keepExisting: true });
    expect((await add(viewer.id)).statusCode).toBe(200);
    expect(await ctx.db`SELECT role FROM project_members WHERE project_id = ${pid} AND user_id = ${viewer.id}`).toMatchObject([{ role: "viewer" }]);
    const ownerId = (await ctx.db<{ owner_id: number }[]>`SELECT owner_id FROM projects WHERE id = ${pid}`)[0]!.owner_id;
    expect((await add(ownerId)).statusCode).toBe(200);
    expect(await ctx.db`SELECT role FROM project_members WHERE project_id = ${pid} AND user_id = ${ownerId}`).toMatchObject([{ role: "admin" }]);
    // Without the flag the call still changes a role, as the members section does.
    await call(ctx.admin, "POST", `/api/projects/${pid}/members`, { userId: viewer.id, role: "editor" });
    expect(await ctx.db`SELECT role FROM project_members WHERE project_id = ${pid} AND user_id = ${viewer.id}`).toMatchObject([{ role: "editor" }]);
  });
});
