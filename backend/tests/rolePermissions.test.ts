import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ArchiveDTO, BacklogDTO, PhaseListDTO, TaskDTO, UserDTO } from "@powerscape/shared";
import { projectRoleFor } from "../src/services/accessService.js";
import type { UserRow } from "../src/services/authService.js";
import { as, createOutsider, createProject, createUser, defaultWorkspaceId, setup, type TestContext } from "./helpers.js";

/**
 * The role rules from the permissions audit: who creates projects, who deletes archived items for
 * good, whom a workspace admin's user picker lists and lets them add, and the backlog's admins.
 */

let ctx: TestContext;
let workspaceId: number;
let pid: number;
let phaseId: number;
let wa: { cookie: string; id: number };
let owner: { cookie: string; id: number };
let editor: { cookie: string; id: number };
let viewer: { cookie: string; id: number };

beforeEach(async () => {
  ctx = await setup();
  workspaceId = await defaultWorkspaceId(ctx);
  wa = await createUser(ctx, "wa@example.com", "workspace_admin");
  owner = await createUser(ctx, "owner@example.com");
  editor = await createUser(ctx, "editor@example.com");
  viewer = await createUser(ctx, "viewer@example.com");
  // Owned by a plain member, who is its project admin.
  pid = await createProject(ctx, owner.cookie, "Alpha", "2030-01-07", "2030-03-29");
  phaseId = ((await call(owner.cookie, "GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).phases[0]!.id;
  await call(owner.cookie, "POST", `/api/projects/${pid}/members`, { userId: editor.id, role: "editor" });
});
afterEach(async () => {
  await ctx.app.close();
});

const call = (cookie: string, method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT", url: string, payload?: object) =>
  as(ctx, cookie, { method, url, ...(payload ? { payload } : {}) });

const newProject = { name: "Beta", startDate: "2030-01-07", predictedEndDate: "2030-02-01" };

async function archivedTask(cookie: string, projectId = pid, phase = phaseId): Promise<number> {
  const created = await call(cookie, "POST", `/api/projects/${projectId}/tasks`, { phaseId: phase, title: "Old" });
  const id = (created.json() as { task: TaskDTO }).task.id;
  expect((await call(cookie, "POST", `/api/tasks/${id}/archive`)).statusCode).toBe(200);
  return id;
}

describe("creating a project", () => {
  it("is for workspace admins and the Global Admin only", async () => {
    for (const u of [owner, editor, viewer]) {
      const res = await call(u.cookie, "POST", "/api/projects", newProject);
      expect(res.statusCode).toBe(403);
      expect(res.json().error).toBe("Only a workspace admin can create projects");
    }
    expect((await call(wa.cookie, "POST", "/api/projects", { ...newProject, ownerId: editor.id })).statusCode).toBe(201);
    expect((await call(ctx.admin, "POST", "/api/projects", newProject)).statusCode).toBe(201);
  });

  it("leaves a change of owner to project admins", async () => {
    expect((await call(editor.cookie, "PATCH", `/api/projects/${pid}`, { ownerId: editor.id })).statusCode).toBe(403);
    expect((await call(viewer.cookie, "PATCH", `/api/projects/${pid}`, { ownerId: viewer.id })).statusCode).toBe(403);
  });
});

describe("deleting archived items for good", () => {
  it("refuses project admins and editors on the roadmap, and allows workspace admins", async () => {
    const task = await archivedTask(owner.cookie);
    expect((await call(editor.cookie, "DELETE", `/api/tasks/${task}/permanent`)).statusCode).toBe(403);
    const refused = await call(owner.cookie, "DELETE", `/api/tasks/${task}/permanent`);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error).toBe("Only a workspace admin can delete archived items permanently");
    expect(((await call(owner.cookie, "GET", "/api/archive")).json() as ArchiveDTO).tasks).toMatchObject([{ id: task, canDelete: false }]);
    expect(((await call(wa.cookie, "GET", "/api/archive")).json() as ArchiveDTO).tasks).toMatchObject([{ id: task, canDelete: true }]);
    expect((await call(wa.cookie, "DELETE", `/api/tasks/${task}/permanent`)).statusCode).toBe(204);
  });

  it("applies to archived phases and projects too", async () => {
    const extra = await call(owner.cookie, "POST", `/api/projects/${pid}/phases`, { name: "Extra" });
    const extraId = (extra.json() as { id: number }).id;
    expect((await call(owner.cookie, "POST", `/api/phases/${extraId}/archive`)).statusCode).toBe(200);
    expect((await call(owner.cookie, "DELETE", `/api/phases/${extraId}/permanent`)).statusCode).toBe(403);
    expect((await call(wa.cookie, "DELETE", `/api/phases/${extraId}/permanent`)).statusCode).toBe(204);

    expect((await call(owner.cookie, "PATCH", `/api/projects/${pid}`, { status: "archived" })).statusCode).toBe(200);
    // The owner still restores it, but can't delete it.
    expect(((await call(owner.cookie, "GET", "/api/archive")).json() as ArchiveDTO).projects).toMatchObject([{ id: pid, canManage: true, canDelete: false }]);
    expect((await call(owner.cookie, "DELETE", `/api/projects/${pid}/permanent`)).statusCode).toBe(403);
    expect((await call(wa.cookie, "DELETE", `/api/projects/${pid}/permanent`)).statusCode).toBe(204);
  });

  it("refuses members on the backlog", async () => {
    const created = await call(editor.cookie, "POST", "/api/backlog/tasks", { title: "Idea" });
    const id = (created.json() as TaskDTO).id;
    expect((await call(editor.cookie, "POST", `/api/tasks/${id}/archive`)).statusCode).toBe(200);
    expect((await call(editor.cookie, "DELETE", `/api/tasks/${id}/permanent`)).statusCode).toBe(403);
    expect((await call(wa.cookie, "DELETE", `/api/tasks/${id}/permanent`)).statusCode).toBe(204);
  });

  it("still lets the owner of the Personal Board delete their own", async () => {
    const board = (await call(editor.cookie, "GET", "/api/personal-project")).json() as { project: { id: number } };
    const columns = (await call(editor.cookie, "GET", `/api/projects/${board.project.id}/phases`)).json() as PhaseListDTO;
    const task = await archivedTask(editor.cookie, board.project.id, columns.phases[0]!.id);
    expect((await call(editor.cookie, "DELETE", `/api/tasks/${task}/permanent`)).statusCode).toBe(204);
  });
});

describe("a workspace admin's user picker", () => {
  it("lists only active members of the workspaces they administer, and adds only them", async () => {
    const outsider = await createOutsider(ctx, "outsider@example.com");
    const ids = ((await call(wa.cookie, "GET", "/api/users?all=1")).json() as UserDTO[]).map((u) => u.id);
    expect(ids).toEqual(expect.arrayContaining([wa.id, owner.id, editor.id, viewer.id]));
    expect(ids).not.toContain(outsider.id);
    // The Global Admin still sees everyone.
    expect(((await call(ctx.admin, "GET", "/api/users?all=1")).json() as UserDTO[]).map((u) => u.id)).toContain(outsider.id);

    // Adding someone from outside their workspaces reads as an unknown user.
    const created = await call(ctx.admin, "POST", "/api/workspaces", { name: "Second" });
    const second = (created.json() as { id: number }).id;
    await call(ctx.admin, "PUT", "/api/me/workspace", { workspaceId });
    expect((await call(ctx.admin, "POST", `/api/workspaces/${second}/members`, { userId: wa.id, role: "admin" })).statusCode).toBe(201);
    expect((await call(wa.cookie, "POST", `/api/workspaces/${second}/members`, { userId: outsider.id })).statusCode).toBe(404);
    // A member of a workspace they administer may be added.
    expect((await call(wa.cookie, "POST", `/api/workspaces/${second}/members`, { userId: editor.id })).statusCode).toBe(201);

    // A deactivated member drops out of the list.
    expect((await call(ctx.admin, "PATCH", `/api/users/${viewer.id}`, { isActive: false })).statusCode).toBe(200);
    expect(((await call(wa.cookie, "GET", "/api/users?all=1")).json() as UserDTO[]).map((u) => u.id)).not.toContain(viewer.id);
  });
});

describe("the backlog", () => {
  it("makes workspace admins its admins, and everyone else an editor", async () => {
    const backlog = (await call(editor.cookie, "GET", "/api/backlog")).json() as BacklogDTO;
    const row = async (id: number) => (await ctx.db<UserRow[]>`SELECT * FROM users WHERE id = ${id}`)[0]!;
    expect(await projectRoleFor(ctx.db, await row(wa.id), backlog.projectId)).toBe("admin");
    expect(await projectRoleFor(ctx.db, await row(editor.id), backlog.projectId)).toBe("editor");
    expect(await projectRoleFor(ctx.db, await row(viewer.id), backlog.projectId)).toBe("editor");
  });
});
