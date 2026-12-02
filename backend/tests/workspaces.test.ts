import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  ArchiveDTO,
  BacklogDTO,
  InvitationDTO,
  NotificationListDTO,
  PhaseListDTO,
  PinnedTaskDTO,
  ProjectDetailDTO,
  ProjectListDTO,
  SearchResultsDTO,
  TagDTO,
  TaskDTO,
  TeamOverviewDTO,
  WorkspaceDTO,
} from "@powerscape/shared";
import { notificationMailSettled } from "../src/services/notificationService.js";
import { as, createApiKey, createProject, createUser, defaultWorkspaceId, PASSWORD, setup, toolOk, callTool, type TestContext } from "./helpers.js";

let ctx: TestContext;
let home: number;

beforeEach(async () => {
  ctx = await setup();
  home = await defaultWorkspaceId(ctx);
});
afterEach(async () => {
  await ctx.app.close();
});

const call = (cookie: string, method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT", url: string, payload?: object) =>
  as(ctx, cookie, { method, url, ...(payload ? { payload } : {}) });

async function newWorkspace(name: string): Promise<number> {
  const res = await call(ctx.admin, "POST", "/api/workspaces", { name });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as WorkspaceDTO).id;
}
const switchTo = (cookie: string, workspaceId: number) => call(cookie, "PUT", "/api/me/workspace", { workspaceId });
const firstPhase = async (cookie: string, projectId: number) =>
  ((await call(cookie, "GET", `/api/projects/${projectId}/phases`)).json() as PhaseListDTO).phases[0]!.id;
async function addTask(cookie: string, projectId: number, title: string, extra: Record<string, unknown> = {}): Promise<TaskDTO> {
  const res = await call(cookie, "POST", `/api/projects/${projectId}/tasks`, { phaseId: await firstPhase(cookie, projectId), title, ...extra });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as { task: TaskDTO }).task;
}
/** Signs up through an invitation's link and returns the new account's id. */
async function signUp(inviteUrl: string, displayName: string): Promise<number> {
  const token = inviteUrl.split("/invite/")[1];
  const reg = await ctx.app.inject({ method: "POST", url: "/api/auth/local/register", payload: { token, displayName, password: PASSWORD } });
  if (reg.statusCode !== 201) throw new Error(reg.body);
  return (reg.json() as { id: number }).id;
}

describe("workspaces", () => {
  it("only the Global Admin creates, renames and deletes them; names are unique regardless of case", async () => {
    const member = await createUser(ctx, "m@example.com");
    expect((await call(member.cookie, "POST", "/api/workspaces", { name: "Mine" })).statusCode).toBe(403);
    const created = await call(ctx.admin, "POST", "/api/workspaces", { name: "Sales" });
    expect(created.json()).toMatchObject({ name: "Sales", myRole: "admin" });
    const id = (created.json() as WorkspaceDTO).id;
    // Creating switches the creator to it.
    expect((await call(ctx.admin, "GET", "/api/auth/me")).json()).toMatchObject({ currentWorkspaceId: id });
    expect((await call(ctx.admin, "POST", "/api/workspaces", { name: "SALES" })).statusCode).toBe(409);
    expect((await call(member.cookie, "PATCH", `/api/workspaces/${id}`, { name: "X" })).statusCode).toBe(403);
    expect((await call(ctx.admin, "PATCH", `/api/workspaces/${id}`, { name: "Sales EU" })).json()).toMatchObject({ name: "Sales EU" });
    expect((await call(member.cookie, "DELETE", `/api/workspaces/${id}`)).statusCode).toBe(403);
    expect((await call(ctx.admin, "DELETE", `/api/workspaces/${id}`)).statusCode).toBe(204);
    // The last one never goes.
    expect((await call(ctx.admin, "DELETE", `/api/workspaces/${home}`)).statusCode).toBe(409);
    // Each change is written to the activity log.
    expect(await ctx.db`SELECT action FROM audit_log WHERE entity_type = 'workspace' AND entity_id = ${id} ORDER BY id`).toEqual([
      { action: "workspace_created" },
      { action: "workspace_renamed" },
      { action: "workspace_deleted" },
    ]);
  });

  it("can't be deleted while it has projects, archived ones included, or backlog tasks", async () => {
    const other = await newWorkspace("Other");
    const pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
    await call(ctx.admin, "DELETE", `/api/projects/${pid}`); // archives
    expect((await call(ctx.admin, "DELETE", `/api/workspaces/${other}`)).statusCode).toBe(409);
    await call(ctx.admin, "DELETE", `/api/projects/${pid}/permanent`);
    const task = await call(ctx.admin, "POST", "/api/backlog/tasks", { title: "Left over" });
    expect((await call(ctx.admin, "DELETE", `/api/workspaces/${other}`)).statusCode).toBe(409);
    await call(ctx.admin, "DELETE", `/api/tasks/${(task.json() as TaskDTO).id}`);
    expect((await call(ctx.admin, "DELETE", `/api/workspaces/${other}`)).statusCode).toBe(204);
  });

  it("keeps projects, backlog, tags and search apart, and refuses workspaces the user isn't in", async () => {
    const ann = await createUser(ctx, "ann@example.com");
    const pid = await createProject(ctx, ctx.admin, "Home project", "2030-01-07", "2030-03-29");
    await call(ctx.admin, "POST", "/api/backlog/tasks", { title: "Home chore" });
    await call(ctx.admin, "POST", "/api/tags", { name: "home-tag", color: "#112233" });
    const other = await newWorkspace("Other");
    // The admin is now in Other: an empty roadmap, backlog and tag list.
    expect(((await call(ctx.admin, "GET", "/api/projects")).json() as ProjectListDTO).projects).toEqual([]);
    expect(((await call(ctx.admin, "GET", "/api/backlog")).json() as BacklogDTO).tasks).toEqual([]);
    expect((await call(ctx.admin, "GET", "/api/tags")).json()).toEqual([]);
    expect(((await call(ctx.admin, "GET", `/api/projects?workspaceId=${home}`)).json() as ProjectListDTO).projects.map((p) => p.id)).toEqual([pid]);
    // Ann isn't in Other: an explicit workspaceId reads as not found, and switching is refused.
    for (const url of [`/api/projects?workspaceId=${other}`, `/api/backlog?workspaceId=${other}`, `/api/tags?workspaceId=${other}`, `/api/search?q=x&workspaceId=${other}`]) {
      expect((await call(ann.cookie, "GET", url)).statusCode, url).toBe(404);
    }
    expect((await switchTo(ann.cookie, other)).statusCode).toBe(404);
    const otherPid = await createProject(ctx, ctx.admin, "Other project", "2030-01-07", "2030-03-29");
    expect((await call(ann.cookie, "GET", `/api/projects/${otherPid}`)).statusCode).toBe(404);
    // Ann finds her own workspace's project, never the other's.
    expect(((await call(ann.cookie, "GET", "/api/search?q=project")).json() as { projects: { id: number }[] }).projects.map((p) => p.id)).toEqual([pid]);
  });

  it("remembers the current workspace across sessions", async () => {
    const other = await newWorkspace("Other");
    await switchTo(ctx.admin, home);
    const login = await ctx.app.inject({ method: "POST", url: "/api/auth/local/login", payload: { email: "admin@example.com", password: PASSWORD } });
    expect(login.json()).toMatchObject({ currentWorkspaceId: home });
    expect((await switchTo(ctx.admin, other)).json()).toEqual({ currentWorkspaceId: other });
    expect((await call(ctx.admin, "GET", "/api/auth/me")).json()).toMatchObject({ currentWorkspaceId: other });
  });

  it("switching changes the roadmap, backlog, Team Overview, Archived and search", async () => {
    const pid = await createProject(ctx, ctx.admin, "Home needle", "2030-01-07", "2030-03-29");
    const open = await addTask(ctx.admin, pid, "Open needle");
    const archived = await addTask(ctx.admin, pid, "Archived needle");
    await call(ctx.admin, "POST", `/api/tasks/${archived.id}/archive`);
    await call(ctx.admin, "POST", "/api/backlog/tasks", { title: "Backlog needle" });
    const sees = async () => ({
      projects: ((await call(ctx.admin, "GET", "/api/projects")).json() as ProjectListDTO).projects.map((p) => p.id),
      backlog: ((await call(ctx.admin, "GET", "/api/backlog")).json() as BacklogDTO).tasks.map((t) => t.title),
      overview: ((await call(ctx.admin, "GET", "/api/overview/team")).json() as TeamOverviewDTO).users.flatMap((u) => u.openByProject.map((p) => p.projectId)),
      archived: ((await call(ctx.admin, "GET", "/api/archive")).json() as ArchiveDTO).tasks.map((t) => t.id),
      search: ((await call(ctx.admin, "GET", "/api/search?q=needle")).json() as SearchResultsDTO).tasks.map((t) => t.id).sort((a, b) => a - b),
    });
    const atHome = await sees();
    expect(atHome).toMatchObject({ projects: [pid], backlog: ["Backlog needle"], overview: [pid], archived: [archived.id] });
    expect(atHome.search).toContain(open.id);

    await newWorkspace("Other");
    expect(await sees()).toEqual({ projects: [], backlog: [], overview: [], archived: [], search: [] });
    await switchTo(ctx.admin, home);
    expect(await sees()).toEqual(atHome);
  });
});

describe("membership", () => {
  it("workspace admins add and promote members but don't demote or remove admins; removal drops project access", async () => {
    const wa = await createUser(ctx, "wa@example.com", "workspace_admin");
    const ann = await createUser(ctx, "ann@example.com");
    const other = await newWorkspace("Other");
    // The workspace admin of Default isn't one of Other.
    expect((await call(wa.cookie, "POST", `/api/workspaces/${other}/members`, { userId: ann.id })).statusCode).toBe(403);
    expect((await call(ctx.admin, "POST", `/api/workspaces/${other}/members`, { userId: wa.id, role: "admin" })).statusCode).toBe(201);
    expect((await call(wa.cookie, "POST", `/api/workspaces/${other}/members`, { userId: ann.id })).statusCode).toBe(201);
    const notified = (await call(ann.cookie, "GET", "/api/notifications")).json() as NotificationListDTO;
    expect(notified.notifications[0]).toMatchObject({ type: "workspace_member_added", entityType: "workspace", entityId: other, workspaceId: other, workspaceName: "Other" });

    const pid = await createProject(ctx, ctx.admin, "Other project", "2030-01-07", "2030-03-29");
    await call(ctx.admin, "POST", `/api/projects/${pid}/members`, { userId: ann.id, role: "editor" });
    await call(ctx.admin, "POST", `/api/projects/${pid}/subscribers`, { userId: ann.id, role: "cc" });
    expect((await call(wa.cookie, "DELETE", `/api/workspaces/${other}/members/${ann.id}`)).statusCode).toBe(204);
    expect(
      (await ctx.db<{ action: string }[]>`SELECT action FROM audit_log WHERE entity_type = 'workspace' AND entity_id = ${other} ORDER BY id`).map((r) => r.action),
    ).toEqual(["workspace_created", "workspace_member_added", "workspace_member_added", "workspace_member_removed"]);
    expect(await ctx.db`SELECT 1 FROM project_members WHERE project_id = ${pid} AND user_id = ${ann.id}`).toHaveLength(0);
    expect(await ctx.db`SELECT 1 FROM subscribers WHERE project_id = ${pid} AND user_id = ${ann.id}`).toHaveLength(0);
    expect((await call(ann.cookie, "GET", `/api/projects/${pid}`)).statusCode).toBe(404);
    // Pickers only offer members: a non-member can't be added to the project.
    expect((await call(ctx.admin, "POST", `/api/projects/${pid}/members`, { userId: ann.id, role: "viewer" })).statusCode).toBe(400);
  });

  it("an invitation to an existing account adds the memberships directly", async () => {
    const ann = await createUser(ctx, "ann@example.com");
    const other = await newWorkspace("Other");
    const res = await call(ctx.admin, "POST", "/api/invitations", { email: "ann@example.com", workspaces: [{ workspaceId: other, role: "admin" }] });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ appliedDirectly: true });
    expect(await ctx.db`SELECT role FROM workspace_members WHERE workspace_id = ${other} AND user_id = ${ann.id}`).toEqual([{ role: "admin" }]);
  });

  it("sign-up adds the invitation's workspace and project memberships, an invited admin as project admin", async () => {
    const pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
    const res = await call(ctx.admin, "POST", "/api/invitations", {
      email: "new@example.com",
      workspaces: [{ workspaceId: home, role: "admin" }],
      projects: [{ projectId: pid, role: "viewer" }],
    });
    const token = (res.json() as { inviteUrl: string }).inviteUrl.split("/invite/")[1];
    const reg = await ctx.app.inject({ method: "POST", url: "/api/auth/local/register", payload: { token, displayName: "New", password: PASSWORD } });
    const id = (reg.json() as { id: number; currentWorkspaceId: number }).id;
    expect(reg.json()).toMatchObject({ currentWorkspaceId: home });
    expect(await ctx.db`SELECT role FROM workspace_members WHERE user_id = ${id}`).toEqual([{ role: "admin" }]);
    expect(await ctx.db`SELECT role FROM project_members WHERE user_id = ${id}`).toEqual([{ role: "admin" }]);
  });
});

describe("workspace admins", () => {
  it("are admins only in the workspaces they administer", async () => {
    const wa = await createUser(ctx, "wa@example.com", "workspace_admin");
    const homePid = await createProject(ctx, ctx.admin, "Home project", "2030-01-07", "2030-03-29");
    const homeTag = (await call(ctx.admin, "POST", "/api/tags", { name: "home", color: "#112233" })).json() as TagDTO;
    const other = await newWorkspace("Other");
    await call(ctx.admin, "POST", `/api/workspaces/${other}/members`, { userId: wa.id, role: "member" });
    const otherPid = await createProject(ctx, ctx.admin, "Other project", "2030-01-07", "2030-03-29");
    const otherTag = (await call(ctx.admin, "POST", "/api/tags", { name: "other", color: "#112233" })).json() as TagDTO;

    expect(((await call(wa.cookie, "GET", `/api/projects/${homePid}`)).json() as ProjectDetailDTO).project.myRole).toBe("admin");
    expect((await call(wa.cookie, "PATCH", `/api/tags/${homeTag.id}`, { name: "home 2" })).statusCode).toBe(200);
    // In Other they are a plain member: they read its projects but administer nothing, moderate no
    // tags and manage no members.
    expect(((await call(wa.cookie, "GET", `/api/projects?workspaceId=${other}`)).json() as ProjectListDTO).projects).toMatchObject([
      { id: otherPid, myRole: "viewer" },
    ]);
    expect(((await call(wa.cookie, "GET", `/api/projects/${otherPid}`)).json() as ProjectDetailDTO).project.myRole).toBe("viewer");
    expect((await call(wa.cookie, "PATCH", `/api/tags/${otherTag.id}`, { name: "other 2" })).statusCode).toBe(403);
    expect((await call(wa.cookie, "PATCH", `/api/workspaces/${other}/members/${wa.id}`, { role: "admin" })).statusCode).toBe(403);
    expect((await call(wa.cookie, "POST", "/api/invitations", { email: "x@example.com", workspaces: [{ workspaceId: other, role: "member" }] })).statusCode).toBe(403);
  });

  it("invite into their own workspaces and projects, never elsewhere or as Global Admin, and see and revoke only their own invitations", async () => {
    const wa = await createUser(ctx, "wa@example.com", "workspace_admin");
    const homePid = await createProject(ctx, ctx.admin, "Home project", "2030-01-07", "2030-03-29");
    const other = await newWorkspace("Other");
    const otherPid = await createProject(ctx, ctx.admin, "Other project", "2030-01-07", "2030-03-29");

    // An invited workspace admin is a project admin whatever role was picked; a member gets the role picked.
    const asAdmin = await call(wa.cookie, "POST", "/api/invitations", {
      email: "new-admin@example.com",
      workspaces: [{ workspaceId: home, role: "admin" }],
      projects: [{ projectId: homePid, role: "viewer" }],
    });
    expect(asAdmin.statusCode).toBe(201);
    const asMember = await call(wa.cookie, "POST", "/api/invitations", {
      email: "new-member@example.com",
      workspaces: [{ workspaceId: home, role: "member" }],
      projects: [{ projectId: homePid, role: "editor" }],
    });
    expect(asMember.statusCode).toBe(201);
    const adminId = await signUp((asAdmin.json() as { inviteUrl: string }).inviteUrl, "New admin");
    const memberId = await signUp((asMember.json() as { inviteUrl: string }).inviteUrl, "New member");
    expect(await ctx.db`SELECT user_id, workspace_id, role FROM workspace_members WHERE user_id IN (${adminId}, ${memberId}) ORDER BY user_id`).toEqual([
      { user_id: adminId, workspace_id: home, role: "admin" },
      { user_id: memberId, workspace_id: home, role: "member" },
    ]);
    expect(await ctx.db`SELECT user_id, role FROM project_members WHERE project_id = ${homePid} AND user_id IN (${adminId}, ${memberId}) ORDER BY user_id`).toEqual([
      { user_id: adminId, role: "admin" },
      { user_id: memberId, role: "editor" },
    ]);

    // Refused: a workspace they don't administer, a project outside the granted workspaces, the Global Admin role.
    const refused = [
      { email: "x@example.com", workspaces: [{ workspaceId: other, role: "member" }] },
      { email: "x@example.com", workspaces: [{ workspaceId: home, role: "member" }], projects: [{ projectId: otherPid, role: "viewer" }] },
      { email: "x@example.com", workspaces: [{ workspaceId: home, role: "member" }], systemRole: "global_admin" },
    ];
    for (const payload of refused) {
      expect((await call(wa.cookie, "POST", "/api/invitations", payload)).statusCode, JSON.stringify(payload)).toBeGreaterThanOrEqual(400);
    }
    expect(await ctx.db`SELECT 1 FROM invitations WHERE email = 'x@example.com'`).toHaveLength(0);

    // They see and revoke only the pending invitations they sent; the Global Admin sees all of them.
    const mine = ((await call(wa.cookie, "POST", "/api/invitations", { email: "mine@example.com", workspaces: [{ workspaceId: home, role: "member" }] })).json() as { invitation: InvitationDTO }).invitation;
    const theirs = ((await call(ctx.admin, "POST", "/api/invitations", { email: "theirs@example.com", workspaces: [{ workspaceId: home, role: "member" }] })).json() as { invitation: InvitationDTO }).invitation;
    expect(((await call(wa.cookie, "GET", "/api/invitations")).json() as InvitationDTO[]).map((i) => i.email)).toEqual(["mine@example.com"]);
    expect(((await call(ctx.admin, "GET", "/api/invitations")).json() as InvitationDTO[]).map((i) => i.email).sort()).toEqual(["mine@example.com", "theirs@example.com"]);
    expect((await call(wa.cookie, "DELETE", `/api/invitations/${theirs.id}`)).statusCode).toBe(404);
    expect((await call(wa.cookie, "POST", `/api/invitations/${theirs.id}/resend`)).statusCode).toBe(404);
    expect((await call(wa.cookie, "DELETE", `/api/invitations/${mine.id}`)).statusCode).toBe(204);
    expect(((await call(ctx.admin, "GET", "/api/invitations")).json() as InvitationDTO[]).map((i) => i.email)).toEqual(["theirs@example.com"]);
  });
});

describe("one Global Admin", () => {
  it("transfers the role with the password, keeping the old one's workspace access, and notifies the new one", async () => {
    const ann = await createUser(ctx, "ann@example.com");
    const other = await newWorkspace("Other");
    const [{ id: adminId }] = await ctx.db<{ id: number }[]>`SELECT id FROM users WHERE system_role = 'global_admin'`;
    expect((await call(ann.cookie, "POST", "/api/admin/transfer", { targetUserId: ann.id, password: PASSWORD })).statusCode).toBe(403);
    expect((await call(ctx.admin, "POST", "/api/admin/transfer", { targetUserId: ann.id, password: "wrong password!" })).statusCode).toBe(400);
    // The Global Admin can't be deactivated while holding the role, nor deleted: only they delete
    // accounts, never their own (and anyone else gets a 403).
    expect((await call(ctx.admin, "PATCH", `/api/users/${adminId}`, { isActive: false })).statusCode).toBe(400);
    expect((await call(ctx.admin, "DELETE", `/api/users/${adminId}`)).statusCode).toBe(400);
    expect((await call(ann.cookie, "DELETE", `/api/users/${adminId}`)).statusCode).toBe(403);
    // Nor does the team list give anyone the role: the only change of system role is a transfer.
    expect((await call(ctx.admin, "PATCH", `/api/users/${ann.id}`, { systemRole: "global_admin" })).statusCode).toBe(400);
    expect(await ctx.db`SELECT system_role FROM users WHERE id = ${ann.id}`).toEqual([{ system_role: "member" }]);
    const res = await call(ctx.admin, "POST", "/api/admin/transfer", { targetUserId: ann.id, password: PASSWORD });
    expect(res.statusCode).toBe(200);
    expect(await ctx.db`SELECT id FROM users WHERE system_role = 'global_admin'`).toEqual([{ id: ann.id }]);
    expect(await ctx.db`SELECT workspace_id, role FROM workspace_members WHERE user_id = ${adminId} ORDER BY workspace_id`).toEqual([
      { workspace_id: home, role: "admin" },
      { workspace_id: other, role: "admin" },
    ]);
    expect(await ctx.db`SELECT action, entity_id FROM audit_log WHERE action = 'global_admin_transferred'`).toEqual([
      { action: "global_admin_transferred", entity_id: ann.id },
    ]);
    const inbox = (await call(ann.cookie, "GET", "/api/notifications")).json() as NotificationListDTO;
    expect(inbox.notifications.map((n) => n.type)).toContain("global_admin_transferred");
    await notificationMailSettled();
    expect(ctx.mail.sent.some((m) => m.to === "ann@example.com" && m.subject.includes("Global Admin"))).toBe(true);
    expect((await call(ctx.admin, "GET", "/api/team")).statusCode).toBe(403);
    // The new Global Admin's account is the one that can't be deactivated now.
    expect((await call(ctx.admin, "PATCH", `/api/users/${ann.id}`, { isActive: false })).statusCode).toBe(403);
    expect((await call(ann.cookie, "PATCH", `/api/users/${ann.id}`, { isActive: false })).statusCode).toBe(400);
    // A second Global Admin is refused by the database.
    await expect(ctx.db`UPDATE users SET system_role = 'global_admin' WHERE id = ${adminId}`).rejects.toMatchObject({ code: "23505" });
  });
});

describe("Personal Board across workspaces", () => {
  it("maps tags by name onto personal tags and into the destination workspace, creating missing ones", async () => {
    const pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
    const general = ((await call(ctx.admin, "GET", `/api/projects/${pid}/phases`)).json() as { phases: { id: number }[] }).phases[0]!.id;
    const tag = (await call(ctx.admin, "POST", "/api/tags", { name: "Urgent", color: "#ff0000" })).json() as TagDTO;
    const task = ((await call(ctx.admin, "POST", `/api/projects/${pid}/tasks`, { phaseId: general, title: "Carry me" })).json() as { task: TaskDTO }).task;
    await call(ctx.admin, "POST", `/api/projects/${pid}/tasks`, { phaseId: general, title: "kid", parentId: task.id });
    await call(ctx.admin, "PUT", `/api/tasks/${task.id}/tags`, { tagIds: [tag.id] });

    const onBoard = (await call(ctx.admin, "POST", `/api/tasks/${task.id}/move-to-board`, {})).json() as TaskDTO;
    const personal = (await call(ctx.admin, "GET", "/api/tags?scope=personal")).json() as TagDTO[];
    expect(personal).toMatchObject([{ name: "Urgent", color: "#ff0000" }]);
    expect(onBoard).toMatchObject({ workspaceId: null, tagIds: [personal[0]!.id] });

    // Into another workspace's backlog: the workspace gets its own "Urgent".
    const other = await newWorkspace("Other");
    const moved = (await call(ctx.admin, "POST", `/api/tasks/${task.id}/move-to-backlog`, {})).json() as TaskDTO;
    const otherTags = (await call(ctx.admin, "GET", "/api/tags")).json() as TagDTO[];
    expect(otherTags.map((t) => t.name)).toEqual(["Urgent"]);
    expect(moved).toMatchObject({ workspaceId: other, isBacklog: true, tagIds: [otherTags[0]!.id] });
    const backlog = (await call(ctx.admin, "GET", "/api/backlog")).json() as BacklogDTO;
    expect(backlog.tasks.map((t) => t.title).sort()).toEqual(["Carry me", "kid"]);
    // A backlog task can't skip Personal Board to reach another workspace's roadmap.
    expect((await call(ctx.admin, "POST", `/api/tasks/${task.id}/move-to-roadmap`, { projectId: pid, phaseId: general })).statusCode).toBe(400);
  });

  it("shows the same tasks whatever workspace is current", async () => {
    const board = ((await call(ctx.admin, "GET", "/api/personal-project")).json() as ProjectDetailDTO).project.id;
    const mine = await addTask(ctx.admin, board, "Mine");
    const tasks = async () => ((await call(ctx.admin, "GET", `/api/projects/${board}/phases`)).json() as PhaseListDTO).tasks.map((t) => t.id);
    expect(await tasks()).toEqual([mine.id]);
    await newWorkspace("Other");
    expect(((await call(ctx.admin, "GET", "/api/personal-project")).json() as ProjectDetailDTO).project.id).toBe(board);
    expect(await tasks()).toEqual([mine.id]);
    expect(mine.workspaceId).toBeNull();
  });

  it("lists pins from every workspace with the workspace's name", async () => {
    const pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
    const general = ((await call(ctx.admin, "GET", `/api/projects/${pid}/phases`)).json() as { phases: { id: number }[] }).phases[0]!.id;
    const task = ((await call(ctx.admin, "POST", `/api/projects/${pid}/tasks`, { phaseId: general, title: "Pinned" })).json() as { task: TaskDTO }).task;
    await call(ctx.admin, "PATCH", `/api/tasks/${task.id}`, { isPinned: true });
    await newWorkspace("Other");
    expect((await call(ctx.admin, "GET", "/api/tasks/pinned")).json() as PinnedTaskDTO[]).toMatchObject([
      { id: task.id, workspaceId: home, workspaceName: "Default" },
    ]);
  });
});

describe("calendars", () => {
  it("each workspace keeps its own working weekends and time zone", async () => {
    await call(ctx.admin, "PATCH", "/api/workspace/settings", { workingWeekends: true, timeZone: "Pacific/Auckland" });
    await newWorkspace("Other");
    await call(ctx.admin, "PATCH", "/api/workspace/settings", { workingWeekends: false, timeZone: "UTC" });
    expect((await call(ctx.admin, "GET", "/api/workspace/settings")).json()).toMatchObject({ workingWeekends: false, timeZone: "UTC" });
    await switchTo(ctx.admin, home);
    expect((await call(ctx.admin, "GET", "/api/workspace/settings")).json()).toMatchObject({ workingWeekends: true, timeZone: "Pacific/Auckland" });
  });
});

describe("calendars in use", () => {
  it("phases and projects follow their own workspace's working weekends, not the current one's", async () => {
    // 2030-01-12 and 2030-01-13 are a weekend. Default works weekdays only.
    const homePid = await createProject(ctx, ctx.admin, "Home", "2030-01-07", "2030-03-29");
    await newWorkspace("Other");
    await call(ctx.admin, "PATCH", "/api/workspace/settings", { workingWeekends: true });
    const weekendPhase = { name: "Sat", startDate: "2030-01-12", endDate: "2030-01-13" };
    expect((await call(ctx.admin, "POST", "/api/projects", { name: "Weekend", startDate: "2030-01-12", predictedEndDate: "2030-01-19" })).statusCode).toBe(201);
    // Still in Other, a phase on Default's project keeps Default's calendar.
    expect((await call(ctx.admin, "POST", `/api/projects/${homePid}/phases`, weekendPhase)).statusCode).toBe(400);
    await switchTo(ctx.admin, home);
    expect((await call(ctx.admin, "POST", "/api/projects", { name: "Weekend", startDate: "2030-01-12", predictedEndDate: "2030-01-19" })).statusCode).toBe(400);
  });

  it("a task's due status follows its workspace's time zone, and Personal Board's the current workspace's", async () => {
    // Kiritimati (UTC+14) and Pago Pago (UTC-11) are always on different dates: a reminder at the
    // end of today in Kiritimati is due today there and still days ahead in Pago Pago.
    const kiritimatiToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Kiritimati" }).format(new Date());
    const reminderAt = `${kiritimatiToday}T23:59`;
    await call(ctx.admin, "PATCH", "/api/workspace/settings", { timeZone: "Pacific/Kiritimati" });
    const pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
    const roadmapTask = await addTask(ctx.admin, pid, "Roadmap", { reminderAt });
    const board = ((await call(ctx.admin, "GET", "/api/personal-project")).json() as ProjectDetailDTO).project.id;
    const boardTask = await addTask(ctx.admin, board, "Board", { reminderAt });
    const status = async (id: number) => ((await call(ctx.admin, "GET", `/api/tasks/${id}`)).json() as TaskDTO).dueStatus;
    expect([await status(roadmapTask.id), await status(boardTask.id)]).toEqual(["due_today", "due_today"]);

    await newWorkspace("Other");
    await call(ctx.admin, "PATCH", "/api/workspace/settings", { timeZone: "Pacific/Pago_Pago" });
    // The roadmap task keeps Default's zone; the Personal Board task takes the current (Other's) one.
    expect([await status(roadmapTask.id), await status(boardTask.id)]).toEqual(["due_today", null]);
  });
});

describe("MCP", () => {
  it("acts across the key owner's workspaces and never reads one they aren't in", async () => {
    const ann = await createUser(ctx, "ann@example.com");
    await createProject(ctx, ctx.admin, "Home project", "2030-01-07", "2030-03-29");
    const other = await newWorkspace("Other");
    await createProject(ctx, ctx.admin, "Other project", "2030-01-07", "2030-03-29");
    const adminKey = await createApiKey(ctx, ctx.admin);
    const all = await toolOk(ctx, adminKey, "list_projects");
    expect(all.projects.map((p: { name: string; workspaceId: number }) => [p.name, p.workspaceId]).sort()).toEqual([
      ["Home project", home],
      ["Other project", other],
    ]);
    const only = await toolOk(ctx, adminKey, "list_projects", { workspaceId: other });
    expect(only.projects.map((p: { name: string }) => p.name)).toEqual(["Other project"]);

    const annKey = await createApiKey(ctx, ann.cookie);
    expect((await toolOk(ctx, annKey, "list_workspaces")).workspaces.map((w: WorkspaceDTO) => w.id)).toEqual([home]);
    expect((await callTool(ctx, annKey, "list_projects", { workspaceId: other })).isError).toBe(true);
    expect((await callTool(ctx, annKey, "get_backlog", { workspaceId: other })).isError).toBe(true);
    expect((await callTool(ctx, annKey, "list_tags", { workspaceId: other })).isError).toBe(true);
    expect((await callTool(ctx, annKey, "list_project_tags", { workspaceId: other })).isError).toBe(true);
    expect((await callTool(ctx, annKey, "search", { query: "project", workspaceId: other })).isError).toBe(true);
    expect((await callTool(ctx, annKey, "list_archived", { workspaceId: other })).isError).toBe(true);
    // Without a workspaceId the key owner's workspaces are searched: nothing from Other leaks.
    const found = await toolOk(ctx, annKey, "search", { query: "Other project" });
    expect(JSON.stringify(found)).not.toContain("Other project");
  });
});
