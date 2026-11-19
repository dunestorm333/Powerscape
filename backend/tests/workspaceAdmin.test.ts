import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ArchiveDTO, PhaseListDTO, ProjectListDTO, SearchResultsDTO, TagDTO, TeamOverviewDTO, UserDTO } from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";

let ctx: TestContext;
let pid: number;
let phaseId: number;
let wa: { cookie: string; id: number };
let member: { cookie: string; id: number };
let other: { cookie: string; id: number };
let adminId: number;

beforeEach(async () => {
  ctx = await setup();
  adminId = (await ctx.db<{ id: number }[]>`SELECT id FROM users WHERE email = 'admin@example.com'`)[0]!.id;
  wa = await createUser(ctx, "wa@example.com", "workspace_admin");
  member = await createUser(ctx, "member@example.com");
  other = await createUser(ctx, "other@example.com");
  // Alpha belongs to the Global Admin alone: the Workspace Admin is neither a member nor a subscriber.
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  phaseId = ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}/phases` })).json() as PhaseListDTO).phases[0]!.id;
});
afterEach(async () => {
  await ctx.app.close();
});

const call = (cookie: string, method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT", url: string, payload?: object) =>
  as(ctx, cookie, { method, url, ...(payload ? { payload } : {}) });

describe("the Workspace Admin role", () => {
  it("is the project admin of a project they aren't a member of", async () => {
    const detail = (await call(wa.cookie, "GET", `/api/projects/${pid}`)).json() as { project: { myRole: string } };
    expect(detail.project.myRole).toBe("admin");
    const members = await call(wa.cookie, "GET", `/api/projects/${pid}/members`);
    expect(members.statusCode).toBe(200);
    expect(await ctx.db`SELECT 1 FROM project_members WHERE project_id = ${pid} AND user_id = ${wa.id}`).toHaveLength(0);

    expect((await call(wa.cookie, "PATCH", `/api/projects/${pid}`, { name: "Alpha 2" })).statusCode).toBe(200);
    const task = await call(wa.cookie, "POST", `/api/projects/${pid}/tasks`, { phaseId, title: "From the admin" });
    expect(task.statusCode).toBe(201);
    const phase = await call(wa.cookie, "POST", `/api/projects/${pid}/phases`, { name: "Extra" });
    expect(phase.statusCode).toBeLessThan(300);
  });

  it("manages members and subscribers, and archives and deletes the project", async () => {
    const add = await call(wa.cookie, "POST", `/api/projects/${pid}/members`, { userId: member.id, role: "editor" });
    expect(add.statusCode).toBe(200);
    expect((await call(wa.cookie, "POST", `/api/projects/${pid}/subscribers`, { userId: other.id, role: "cc" })).statusCode).toBeLessThan(300);
    expect((await call(wa.cookie, "DELETE", `/api/projects/${pid}/members/${member.id}`)).statusCode).toBeLessThan(300);

    expect((await call(wa.cookie, "PATCH", `/api/projects/${pid}`, { status: "archived" })).statusCode).toBe(200);
    const archive = (await call(wa.cookie, "GET", "/api/archive")).json() as ArchiveDTO;
    expect(archive.projects).toMatchObject([{ id: pid, canManage: true }]);
    expect((await call(wa.cookie, "DELETE", `/api/projects/${pid}`)).statusCode).toBeLessThan(300);
  });

  it("sees every project in the lists, search and the team overview", async () => {
    await call(ctx.admin, "POST", `/api/projects/${pid}/tasks`, { phaseId, title: "Needle", ownerId: adminId });
    // A plain member sees it too, but only to read.
    expect(((await call(member.cookie, "GET", "/api/projects")).json() as ProjectListDTO).projects).toMatchObject([{ id: pid, myRole: "viewer" }]);
    const list = (await call(wa.cookie, "GET", "/api/projects")).json() as ProjectListDTO;
    expect(list.projects).toMatchObject([{ id: pid, myRole: "admin" }]);

    const search = (await call(wa.cookie, "GET", "/api/search?q=Needle")).json() as SearchResultsDTO;
    expect(search.tasks.map((t) => t.title)).toEqual(["Needle"]);
    const overview = (await call(wa.cookie, "GET", "/api/overview/team")).json() as TeamOverviewDTO;
    expect(overview.users.some((u) => u.openByProject.some((p) => p.projectId === pid))).toBe(true);
    const tasks = (await call(wa.cookie, "GET", "/api/tasks")).json() as { title: string }[];
    expect(tasks.map((t) => t.title)).toContain("Needle");
  });

  it("changes and deletes any tag", async () => {
    const tag = (await call(member.cookie, "POST", "/api/tags", { name: "mine", color: "#112233" })).json() as TagDTO;
    expect((await call(other.cookie, "PATCH", `/api/tags/${tag.id}`, { name: "theirs" })).statusCode).toBe(403);
    expect((await call(wa.cookie, "PATCH", `/api/tags/${tag.id}`, { name: "renamed" })).statusCode).toBe(200);
    expect((await call(wa.cookie, "DELETE", `/api/tags/${tag.id}`)).statusCode).toBeLessThan(300);
  });

  it("changes their workspace's calendar and time zone, but not the app-wide email switch", async () => {
    const set = await call(wa.cookie, "PATCH", "/api/workspace/settings", { workingWeekends: true, timeZone: "Europe/Berlin" });
    expect(set.statusCode).toBe(200);
    expect(set.json()).toMatchObject({ workingWeekends: true, timeZone: "Europe/Berlin" });
    expect((await call(wa.cookie, "PATCH", "/api/workspace/settings", { emailNotifications: false })).statusCode).toBe(403);
    // A plain member of the workspace changes nothing.
    expect((await call(member.cookie, "PATCH", "/api/workspace/settings", { workingWeekends: false })).statusCode).toBe(403);
    // Nor does an admin elsewhere, in a workspace where they are only a member.
    const elsewhere = (await call(ctx.admin, "POST", "/api/workspaces", { name: "Elsewhere" })).json() as { id: number };
    await call(ctx.admin, "POST", `/api/workspaces/${elsewhere.id}/members`, { userId: wa.id, role: "member" });
    await call(wa.cookie, "PUT", "/api/me/workspace", { workspaceId: elsewhere.id });
    expect((await call(wa.cookie, "PATCH", "/api/workspace/settings", { timeZone: "UTC" })).statusCode).toBe(403);
  });

  it("gets no global Settings, invitations, team management or API access to them", async () => {
    expect((await call(wa.cookie, "PATCH", "/api/workspace/settings", { emailNotifications: false })).statusCode).toBe(403);
    // Invitations: only into workspaces they administer, and they see only their own.
    const elsewhere = (await call(ctx.admin, "POST", "/api/workspaces", { name: "Elsewhere" })).json() as { id: number };
    const theirs = (await call(wa.cookie, "GET", "/api/auth/me")).json() as { currentWorkspaceId: number };
    const outside = await call(wa.cookie, "POST", "/api/invitations", { email: "x@example.com", workspaces: [{ workspaceId: elsewhere.id, role: "member" }] });
    expect(outside.statusCode).toBe(403);
    await call(ctx.admin, "POST", "/api/invitations", { email: "by-admin@example.com", workspaces: [{ workspaceId: theirs.currentWorkspaceId, role: "member" }] });
    const own = await call(wa.cookie, "POST", "/api/invitations", { email: "x@example.com", workspaces: [{ workspaceId: theirs.currentWorkspaceId, role: "admin" }] });
    expect(own.statusCode).toBe(201);
    expect(((await call(wa.cookie, "GET", "/api/invitations")).json() as { email: string }[]).map((i) => i.email)).toEqual(["x@example.com"]);
    expect((await call(member.cookie, "GET", "/api/invitations")).statusCode).toBe(403);
    expect((await call(wa.cookie, "PATCH", `/api/users/${member.id}`, { isActive: false })).statusCode).toBe(403);
    expect((await call(wa.cookie, "GET", "/api/backups")).statusCode).toBe(403);
    expect((await call(wa.cookie, "GET", "/api/notifications/template")).statusCode).toBe(403);
    // Deactivated users are part of team management: only a Global Admin lists them.
    await call(ctx.admin, "PATCH", `/api/users/${other.id}`, { isActive: false });
    const listed = (await call(wa.cookie, "GET", "/api/users")).json() as UserDTO[];
    expect(listed.map((u) => u.id)).not.toContain(other.id);
  });

  it("is a workspace role: invited or promoted by admins, demoted only by the Global Admin, never by oneself", async () => {
    const ws = ((await call(ctx.admin, "GET", "/api/auth/me")).json() as { currentWorkspaceId: number }).currentWorkspaceId;
    const invite = await call(ctx.admin, "POST", "/api/invitations", { email: "wa2@example.com", workspaces: [{ workspaceId: ws, role: "admin" }] });
    expect(invite.statusCode).toBe(201);
    expect(invite.json()).toMatchObject({ invitation: { email: "wa2@example.com", workspaces: [{ workspaceId: ws, role: "admin" }] } });
    expect(await ctx.db`SELECT system_role FROM invitations WHERE email = 'wa2@example.com'`).toEqual([{ system_role: "member" }]);
    // A workspace admin promotes a member, but can't take the role away again.
    const promoted = await call(wa.cookie, "PATCH", `/api/workspaces/${ws}/members/${member.id}`, { role: "admin" });
    expect(promoted.json()).toMatchObject({ userId: member.id, role: "admin" });
    expect((await call(wa.cookie, "PATCH", `/api/workspaces/${ws}/members/${member.id}`, { role: "member" })).statusCode).toBe(403);
    expect((await call(wa.cookie, "DELETE", `/api/workspaces/${ws}/members/${member.id}`)).statusCode).toBe(403);
    const demoted = await call(ctx.admin, "PATCH", `/api/workspaces/${ws}/members/${member.id}`, { role: "member" });
    expect(demoted.json()).toMatchObject({ role: "member" });
    expect((await call(ctx.admin, "PATCH", `/api/workspaces/${ws}/members/${adminId}`, { role: "member" })).statusCode).toBe(400);
    expect((await call(wa.cookie, "PATCH", `/api/workspaces/${ws}/members/${wa.id}`, { role: "member" })).statusCode).toBe(400);
    // No system role is chosen when inviting: a Global Admin invitation is refused.
    const asGlobal = await call(ctx.admin, "POST", "/api/invitations", { email: "old@example.com", workspaces: [{ workspaceId: ws }], systemRole: "global_admin" });
    expect(asGlobal.statusCode).toBe(400);
  });

  it("is not subscribed to projects they aren't part of", async () => {
    expect(await ctx.db`SELECT 1 FROM subscribers WHERE user_id = ${wa.id}`).toHaveLength(0);
    expect(await ctx.db`SELECT 1 FROM project_members WHERE user_id = ${wa.id}`).toHaveLength(0);
  });
});

describe("admins are never below project admin on a project", () => {
  it("stores the admin role whatever role is requested, and reports the system role", async () => {
    const asEditor = await call(ctx.admin, "POST", `/api/projects/${pid}/members`, { userId: wa.id, role: "viewer" });
    expect(asEditor.statusCode).toBe(200);
    const members = asEditor.json() as { userId: number; role: string; systemRole: string }[];
    expect(members.find((m) => m.userId === wa.id)).toMatchObject({ role: "admin", systemRole: "member", isWorkspaceAdmin: true });
    expect(members.find((m) => m.userId === adminId)).toMatchObject({ role: "admin", systemRole: "global_admin" });

    const again = await call(ctx.admin, "POST", `/api/projects/${pid}/members`, { userId: wa.id, role: "editor", keepExisting: true });
    expect((again.json() as { userId: number; role: string }[]).find((m) => m.userId === wa.id)?.role).toBe("admin");
    const plain = await call(ctx.admin, "POST", `/api/projects/${pid}/members`, { userId: member.id, role: "viewer" });
    expect((plain.json() as { userId: number }[]).find((m) => m.userId === member.id)).toMatchObject({ role: "viewer", isWorkspaceAdmin: false });
  });

  it("raises existing memberships when a member is made a workspace admin", async () => {
    await call(ctx.admin, "POST", `/api/projects/${pid}/members`, { userId: member.id, role: "viewer" });
    const ws = ((await call(ctx.admin, "GET", "/api/auth/me")).json() as { currentWorkspaceId: number }).currentWorkspaceId;
    const promoted = await call(ctx.admin, "PATCH", `/api/workspaces/${ws}/members/${member.id}`, { role: "admin" });
    expect(promoted.statusCode).toBe(200);
    expect(await ctx.db`SELECT role FROM project_members WHERE project_id = ${pid} AND user_id = ${member.id}`).toEqual([{ role: "admin" }]);
  });
});
