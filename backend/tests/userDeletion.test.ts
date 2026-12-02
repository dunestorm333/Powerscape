import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ActivityPageDTO, PhaseListDTO, TaskDTO } from "@powerscape/shared";
import type { TaskResultDTO } from "../src/services/taskService.js";
import { as, column, createProject, createUser, setup, value, type TestContext } from "./helpers.js";

/** Permanently deleting a deactivated account. */

let ctx: TestContext;
beforeEach(async () => {
  ctx = await setup();
});
afterEach(async () => {
  await ctx.app.close();
});

const adminId = async () => value<number>(ctx.db`SELECT id FROM users WHERE system_role = 'global_admin'`);
const del = (cookie: string, id: number) => as(ctx, cookie, { method: "DELETE", url: `/api/users/${id}` });
const deactivate = (id: number) => as(ctx, ctx.admin, { method: "PATCH", url: `/api/users/${id}`, payload: { isActive: false } });

describe("deleting a user", () => {
  it("removes a deactivated account, keeping their work under a former member", async () => {
    const sam = await createUser(ctx, "sam@example.com");
    const pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
    const phaseId = ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${pid}/phases` })).json() as PhaseListDTO).phases[0]!.id;
    await ctx.db`INSERT INTO project_members (project_id, user_id, role) VALUES (${pid}, ${sam.id}, 'editor')`;
    // Sam's own work: a task they created (an activity entry by them) and own, and a comment.
    const created = await as(ctx, sam.cookie, { method: "POST", url: `/api/projects/${pid}/tasks`, payload: { phaseId, title: "Sam's task", ownerId: sam.id } });
    expect(created.statusCode, created.body).toBe(201);
    const task = (created.json() as TaskResultDTO).task as TaskDTO;
    await as(ctx, sam.cookie, { method: "POST", url: `/api/tasks/${task.id}/comments`, payload: { body: "Done soon" } });
    // An archived project they still own, and their Personal Board.
    const old = await createProject(ctx, ctx.admin, "Old", "2030-01-07", "2030-03-29");
    await ctx.db`UPDATE projects SET owner_id = ${sam.id}, status = 'archived' WHERE id = ${old}`;
    await as(ctx, sam.cookie, { method: "GET", url: "/api/personal-project" });
    expect(await value(ctx.db`SELECT count(*)::int FROM projects WHERE personal_owner_id = ${sam.id}`)).toBe(1);

    expect((await del(ctx.admin, sam.id)).statusCode).toBe(409);
    expect((await deactivate(sam.id)).statusCode).toBe(200);
    expect((await del(ctx.admin, sam.id)).statusCode).toBe(204);

    expect(await column(ctx.db`SELECT id FROM users WHERE id = ${sam.id}`)).toEqual([]);
    expect(await value(ctx.db`SELECT count(*)::int FROM projects WHERE personal_owner_id = ${sam.id}`)).toBe(0);
    expect(await value(ctx.db`SELECT owner_id FROM tasks WHERE id = ${task.id}`)).toBeNull();
    expect(await column(ctx.db`SELECT user_id FROM project_members WHERE project_id = ${pid} AND user_id = ${sam.id}`)).toEqual([]);
    // The archived project passes to the admin, who can still manage it.
    const admin = await adminId();
    expect(await value(ctx.db`SELECT owner_id FROM projects WHERE id = ${old}`)).toBe(admin);
    expect(await value(ctx.db`SELECT role FROM project_members WHERE project_id = ${old} AND user_id = ${admin}`)).toBe("admin");
    // Their comment and activity stay, by a former member.
    expect(await value(ctx.db`SELECT count(*)::int FROM task_comments WHERE task_id = ${task.id} AND author_id IS NULL`)).toBe(1);
    const activity = await as(ctx, ctx.admin, { method: "GET", url: `/api/tasks/${task.id}/activity` });
    expect(activity.statusCode).toBe(200);
    expect(JSON.stringify(activity.json() as ActivityPageDTO)).toContain("Former member");
    // The deletion is logged.
    expect(await value(ctx.db`SELECT action FROM audit_log WHERE entity_type = 'user' AND entity_id = ${sam.id}`)).toBe("user_deleted");
    // The team list no longer shows them.
    const team = (await as(ctx, ctx.admin, { method: "GET", url: "/api/team" })).json() as { id: number }[];
    expect(team.map((u) => u.id)).not.toContain(sam.id);
  });

  it("is the Global Admin's alone, and never their own account", async () => {
    const sam = await createUser(ctx, "sam@example.com");
    const wanda = await createUser(ctx, "wanda@example.com", "workspace_admin");
    await deactivate(sam.id);
    expect((await del(sam.cookie, sam.id)).statusCode).toBe(401);
    expect((await del(wanda.cookie, sam.id)).statusCode).toBe(403);
    expect((await del(ctx.admin, await adminId())).statusCode).toBe(400);
    expect((await del(ctx.admin, 999999)).statusCode).toBe(404);
    expect(await column(ctx.db`SELECT id FROM users WHERE id = ${sam.id}`)).toEqual([sam.id]);
  });
});
