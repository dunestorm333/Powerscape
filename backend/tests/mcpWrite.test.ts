import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { READ_ONLY_KEY_MESSAGE } from "../src/mcp/protocol.js";
import { taskWriteTools } from "../src/mcp/taskWriteTools.js";
import { ALL_TOOLS } from "../src/mcp/tools.js";
import { as, asWorkspaceAdmin, callTool, createApiKey, createPhase, createProject, createOutsider, createUser, mcp, setup, toolOk, value, type TestContext } from "./helpers.js";

// The MCP write tools: permissions, archive and restore, moves with previews, the
// MCP-only date rule, audit and undo. Approval for other users' tasks: mcpWriteApproval.test.ts.
// 2030-01-07 is a Monday.

type U = { cookie: string; id: number; key: string };
let ctx: TestContext;
let alex: U; // owns Alpha
let padmin: U, editor: U, viewer: U, sam: U;
let adminKey: string;
let pid: number;
let general: number;

const req = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown, cookie = ctx.admin) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });

async function ok<T>(res: Promise<{ statusCode: number; body: string; json: () => unknown }>): Promise<T> {
  const r = await res;
  if (r.statusCode >= 300) throw new Error(`${r.statusCode}: ${r.body}`);
  return (r.body ? r.json() : undefined) as T;
}

async function user(email: string): Promise<U> {
  const u = await createUser(ctx, email);
  return { ...u, key: await createApiKey(ctx, u.cookie) };
}

const addMember = (projectId: number, u: U, role: "viewer" | "editor" | "admin") =>
  ok(req("POST", `/api/projects/${projectId}/members`, { userId: u.id, role }, alex.cookie));

async function mkTask(extra: Record<string, unknown> = {}, cookie = alex.cookie, phaseId = general): Promise<TaskDTO> {
  return (await ok<{ task: TaskDTO }>(req("POST", `/api/projects/${pid}/tasks`, { phaseId, title: "Build it", ...extra }, cookie))).task;
}

async function refusal(token: string, name: string, args: Record<string, unknown>): Promise<string> {
  const result = await callTool(ctx, token, name, args);
  expect(result.isError, `${name} should be refused`).toBe(true);
  return result.content[0]!.text;
}

const projectDates = (id: number) =>
  ctx.db<{ start_date: string; predicted_end_date: string }[]>`SELECT start_date, predicted_end_date FROM projects WHERE id = ${id}`.then((r) => r[0]!);
const phaseDates = (id: number) => ctx.db<{ start_date: string; end_date: string }[]>`SELECT start_date, end_date FROM project_phases WHERE id = ${id}`.then((r) => r[0]!);

const DATE_RULE = "Through MCP, only the project's owner (alex), a project admin or a system admin can change project and phase dates. Ask one of them, or make the change in the app.";

beforeEach(async () => {
  ctx = await setup();
  adminKey = await createApiKey(ctx, ctx.admin);
  alex = await user("alex@example.com");
  padmin = await user("pat@example.com");
  editor = await user("ed@example.com");
  viewer = await user("vi@example.com");
  sam = await user("sam@example.com");
  pid = await createProject(ctx, alex.cookie, "Alpha", "2030-01-07", "2030-03-29");
  general = (await ok<PhaseListDTO>(req("GET", `/api/projects/${pid}/phases`, undefined, alex.cookie))).phases[0]!.id;
  await addMember(pid, padmin, "admin");
  await addMember(pid, editor, "editor");
  await addMember(pid, viewer, "viewer");
  await addMember(pid, sam, "editor");
});
afterEach(async () => {
  await ctx.app.close();
});

const writeTools = ALL_TOOLS.filter((t) => !t.readOnly);

describe("which write tools exist", () => {
  it("offers the write tools, and none that deletes, undoes or manages people", () => {
    const names = writeTools.map((t) => t.name);
    for (const name of ["create_project", "update_project", "archive_project", "apply_project_move",
      "add_project_dependency", "remove_project_dependency", "set_project_subscriber",
      "create_phase", "update_phase", "reorder_phases", "apply_phase_move", "add_phase_dependency", "remove_phase_dependency",
      "create_task", "create_tasks", "update_task", "update_tasks", "nest_task", "promote_task", "set_task_tags", "link_tasks", "unlink_tasks",
      "set_task_subscriber", "archive_task", "mark_notifications_read"]) {
      expect(names).toContain(name);
    }
    for (const name of names) expect(name).not.toMatch(/delete|undo|redo|eliminat|purge|member|invit|api_?key|settings|password/);
  });

  it("states the approval rule in every task write tool's description, and the date rule in the date tools'", () => {
    for (const tool of taskWriteTools) {
      expect(tool.description, tool.name).toContain("approvalRequired");
      expect(tool.description, tool.name).toContain("only once the user approves it");
    }
    expect(writeTools.find((t) => t.name === "add_task_comment")!.description).toContain("needs no approval");
    for (const name of ["apply_project_move", "apply_phase_move", "create_phase", "link_team_board_phase", "unlink_team_board_phase", "add_phase_dependency", "add_project_dependency", "preview_project_move"]) {
      expect(ALL_TOOLS.find((t) => t.name === name)!.description).toContain("only the project's owner, a project admin or a system admin");
    }
  });

  it("tells the client about approvals and the date rule when it connects", async () => {
    const init = (await mcp(ctx, alex.key, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
    expect(init.result.instructions).toContain("never applied on the first call");
    expect(init.result.instructions).toContain("does not count");
    expect(init.result.instructions).toContain("project or phase start and end dates");
  });

  it("tells the client that task descriptions are Markdown and that sub-task descriptions hold detail", async () => {
    const init = (await mcp(ctx, alex.key, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
    expect(init.result.instructions).toContain("descriptions are Markdown");
    expect(init.result.instructions).toContain("create them as sub-tasks");
    expect(init.result.instructions).toContain("read them before summarising");
    const tools = (await mcp(ctx, alex.key, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json().result.tools as {
      name: string;
      inputSchema: { properties: Record<string, any> };
    }[];
    const schema = (name: string) => tools.find((t) => t.name === name)!.inputSchema.properties;
    expect(schema("create_task").description.description).toContain("Markdown");
    expect(schema("create_task").subtasks.items.properties.description.description).toContain("Markdown");
    expect(schema("update_task").description.description).toContain("Markdown");
    expect(schema("create_tasks").tasks.items.properties.description.description).toContain("Markdown");
    expect(schema("update_tasks").changes.properties.description.description).toContain("Markdown");
    expect(schema("update_tasks").updates.items.properties.description.description).toContain("Markdown");
  });
});

describe("project tags by name", () => {
  const projectTags = () => ctx.db<{ id: number; name: string; color: string }[]>`SELECT id, name::text AS name, color FROM project_tags ORDER BY id`;
  const tagNamesOf = (r: { project: { tags: { name: string }[] } }) => r.project.tags.map((t) => t.name);

  it("reuses a project tag whose name matches regardless of case and creates the others", async () => {
    const client = await ok<{ id: number }>(req("POST", "/api/project-tags", { name: "Client", color: "#ff0000" }, alex.cookie));
    const r = await toolOk(ctx, alex.key, "set_project_tags", {
      projectId: pid,
      tags: [{ name: "client" }, { name: "Internal", color: "#00ff00" }],
      primaryTag: "internal",
    });
    expect(tagNamesOf(r)).toEqual(["Client", "Internal"]);
    expect(r.tags.reused).toEqual([{ id: client.id, name: "Client" }]);
    expect(r.tags.created).toMatchObject([{ name: "Internal", color: "#00ff00" }]);
    expect(r.project.primaryTag.name).toBe("Internal");
    expect((await projectTags()).map((t) => t.name)).toEqual(["Client", "Internal"]);

    // Ids and names mix; empty lists remove every tag.
    const both = await toolOk(ctx, alex.key, "set_project_tags", { projectId: pid, tagIds: [client.id], tags: [{ name: "Partner" }] });
    expect(tagNamesOf(both)).toEqual(["Client", "Partner"]);
    expect((await toolOk(ctx, alex.key, "set_project_tags", { projectId: pid, tagIds: [] })).project.tags).toEqual([]);
    expect(await refusal(alex.key, "set_project_tags", { projectId: pid })).toContain("Give tagIds and/or tags");
  });

  it("creates a project with tags and adds or removes them with update_project", async () => {
    await ok(req("POST", "/api/project-tags", { name: "Q3", color: "#123456" }, alex.cookie));
    // Only workspace admins create projects: a plain member is refused.
    expect(await refusal(alex.key, "create_project", { name: "Nope", startDate: "2030-01-07", predictedEndDate: "2030-02-01" })).toContain(
      "Only a workspace admin can create projects",
    );
    const created = await asWorkspaceAdmin(ctx, alex.cookie, () =>
      toolOk(ctx, alex.key, "create_project", {
        name: "Beta",
        startDate: "2030-01-07",
        predictedEndDate: "2030-02-01",
        tags: [{ name: "q3" }, { name: "Launch" }],
      }),
    );
    expect(tagNamesOf(created)).toEqual(["Q3", "Launch"]);
    expect(created.project.primaryTag.name).toBe("Q3");
    expect(created.tags.created.map((t: { name: string }) => t.name)).toEqual(["Launch"]);

    const beta = created.project.id;
    const updated = await toolOk(ctx, alex.key, "update_project", { projectId: beta, name: "Beta 2", addTags: [{ name: "Risk" }], removeTags: ["LAUNCH"] });
    expect(updated.project.name).toBe("Beta 2");
    expect(tagNamesOf(updated)).toEqual(["Q3", "Risk"]);
    const onlyTags = await toolOk(ctx, alex.key, "update_project", { projectId: beta, removeTagIds: [updated.project.tags[0].id] });
    expect(tagNamesOf(onlyTags)).toEqual(["Risk"]);
  });

  it("needs a project admin, as in the app, and creates no tag when refused", async () => {
    expect(await refusal(editor.key, "set_project_tags", { projectId: pid, tags: [{ name: "Sneaky" }] })).toBe("You don't have permission to do that");
    expect(await refusal(editor.key, "update_project", { projectId: pid, addTags: [{ name: "Sneaky" }] })).toBe("You don't have permission to do that");
    expect(await projectTags()).toEqual([]);
    expect(tagNamesOf(await toolOk(ctx, padmin.key, "set_project_tags", { projectId: pid, tags: [{ name: "Ok" }] }))).toEqual(["Ok"]);
  });
});

describe("same permissions as the user", () => {
  it("refuses every write tool to a read-only key, and lists none of them", async () => {
    const readOnly = await createApiKey(ctx, alex.cookie, { name: "Reader", readOnly: true });
    const listed = (await mcp(ctx, readOnly, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json().result.tools as { name: string }[];
    for (const tool of writeTools) {
      expect(listed.map((t) => t.name)).not.toContain(tool.name);
      expect(await refusal(readOnly, tool.name, {})).toBe(READ_ONLY_KEY_MESSAGE);
    }
    expect(await value(ctx.db`SELECT COUNT(*) FROM audit_log WHERE api_key_id IS NOT NULL`)).toBe(0);
  });

  it("refuses a viewer's writes with the app's own message", async () => {
    const task = await mkTask();
    const rest = (await req("PATCH", `/api/tasks/${task.id}`, { title: "Nope" }, viewer.cookie)).json() as { error: string };
    expect(await refusal(viewer.key, "update_task", { taskId: task.id, title: "Nope" })).toBe(rest.error);
    expect(await refusal(viewer.key, "create_task", { projectId: pid, phaseId: general, title: "Nope" })).toBe(rest.error);
    expect(await refusal(viewer.key, "archive_task", { taskId: task.id })).toBe(rest.error);
    expect(await refusal(viewer.key, "preview_project_move", { projectId: pid, startDate: "2030-01-14", predictedEndDate: "2030-04-05" })).toBe(rest.error);
    expect(await value(ctx.db`SELECT title FROM tasks WHERE id = ${task.id}`)).toBe("Build it");
  });

  it("hides a project from someone outside its workspace, as the app does", async () => {
    const out = await createOutsider(ctx, "out@example.com");
    const outsider = { ...out, key: await createApiKey(ctx, out.cookie) };
    expect(await refusal(outsider.key, "create_task", { projectId: pid, phaseId: general, title: "Hi" })).toBe("Project not found");
    expect(await refusal(outsider.key, "update_project", { projectId: pid, name: "Mine" })).toBe("Project not found");
  });

  it("lets project admins, not editors, archive and restore a project", async () => {
    expect(await refusal(editor.key, "archive_project", { projectId: pid })).toBe("You don't have permission to do that");
    expect((await toolOk(ctx, padmin.key, "archive_project", { projectId: pid })).project.status).toBe("archived");
    expect(await value(ctx.db`SELECT status FROM projects WHERE id = ${pid}`)).toBe("archived");
    expect(await refusal(editor.key, "archive_project", { projectId: pid, restore: true })).toBe("You don't have permission to do that");
    expect((await toolOk(ctx, alex.key, "archive_project", { projectId: pid, restore: true })).project.status).toBe("active");
  });
});

describe("archive and restore tasks", () => {
  it("archives a task with its sub-tasks and restores it, nothing deleted", async () => {
    const task = await mkTask({}, editor.cookie);
    const sub = await mkTask({ parentId: task.id, title: "Part" }, editor.cookie);
    const archived = await toolOk(ctx, editor.key, "archive_task", { taskId: task.id });
    expect(archived.archived).toBe(true);
    expect(await value(ctx.db`SELECT COUNT(*) FROM tasks WHERE id IN (${task.id}, ${sub.id}) AND archived_at IS NOT NULL`)).toBe(2);
    expect((await toolOk(ctx, editor.key, "list_archived", { kind: "tasks" })).tasks.items.map((t: { id: number }) => t.id)).toContain(task.id);
    expect(await refusal(editor.key, "archive_task", { taskId: sub.id })).toBe("This task is already archived");

    expect((await toolOk(ctx, editor.key, "archive_task", { taskId: task.id, restore: true })).restored).toBe(true);
    expect(await value(ctx.db`SELECT COUNT(*) FROM tasks WHERE id IN (${task.id}, ${sub.id}) AND archived_at IS NULL`)).toBe(2);
  });
});

describe("moves: preview and apply", () => {
  it("refuses the apply while the preview's conflicts remain", async () => {
    const beta = await createProject(ctx, alex.cookie, "Beta", "2030-04-01", "2030-05-31");
    // Completed before it is linked: once linked, it couldn't be completed ahead of Alpha.
    await toolOk(ctx, alex.key, "update_project", { projectId: beta, status: "completed" });
    await toolOk(ctx, alex.key, "add_project_dependency", { projectId: beta, predecessorId: pid });

    const preview = await toolOk(ctx, alex.key, "preview_project_move", { projectId: pid, startDate: "2030-01-07", predictedEndDate: "2030-04-30" });
    expect(preview.conflicts).toEqual([{ project: { id: beta, name: "Beta" }, requiredStart: expect.any(String) }]);
    expect(preview.canApply).toBe(false);

    const refused = await callTool(ctx, alex.key, "apply_project_move", { projectId: pid, startDate: "2030-01-07", predictedEndDate: "2030-04-30" });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toBe("This change would move a pinned or completed project. Unpin it or adjust the dates first.");
    expect(refused.structuredContent.details.conflicts).toHaveLength(1);
    expect(await projectDates(pid)).toEqual({ start_date: "2030-01-07", predicted_end_date: "2030-03-29" });
  });

  it("lists the other users' tasks a move would shift, with their owners", async () => {
    await mkTask({ title: "Sam's report", reminderAt: "2030-01-10T09:00" }, sam.cookie);
    await mkTask({ title: "Sam's review", reminderAt: "2030-01-11T09:00" }, sam.cookie);
    await mkTask({ title: "Mine", reminderAt: "2030-01-10T09:00" }, alex.cookie);
    await mkTask({ title: "No reminder" }, sam.cookie);

    const project = await toolOk(ctx, alex.key, "preview_project_move", { projectId: pid, startDate: "2030-01-14", predictedEndDate: "2030-04-05" });
    expect(project.changes[0]).toMatchObject({ project: { id: pid, name: "Alpha" }, newStart: "2030-01-14" });
    expect(project.shiftedTasks).toEqual({
      total: 3,
      yours: 1,
      unowned: 0,
      otherUsers: [{ owner: { id: sam.id, name: "sam" }, count: 2, titles: ["Sam's report", "Sam's review"] }],
      inProjectsYouCantSee: 0,
    });
    expect(project.canApply).toBe(true);

    const phase = await toolOk(ctx, alex.key, "preview_phase_move", { phaseId: general, startDate: "2030-01-14" });
    expect(phase.phaseChanges[0]).toMatchObject({ phaseId: general, newStart: "2030-01-14" });
    expect(phase.shiftedTasks.otherUsers).toEqual([{ owner: { id: sam.id, name: "sam" }, count: 2, titles: ["Sam's report", "Sam's review"] }]);
    // Previews change nothing.
    expect(await projectDates(pid)).toEqual({ start_date: "2030-01-07", predicted_end_date: "2030-03-29" });
    expect(await phaseDates(general)).toEqual({ start_date: "2030-01-07", end_date: "2030-03-29" });

    // A side-effect shift of another user's task needs no approval; the reminders move.
    const applied = await toolOk(ctx, alex.key, "apply_project_move", { projectId: pid, startDate: "2030-01-14", predictedEndDate: "2030-04-05" });
    expect(applied.approvalRequired).toBeUndefined();
    expect(await value(ctx.db`SELECT reminder_at FROM tasks WHERE title = 'Sam''s report'`)).toBe("2030-01-17T09:00");
  });
});

describe("project and phase dates only for owners and admins", () => {
  it("refuses an editor's date changes but lets them preview", async () => {
    const preview = await toolOk(ctx, editor.key, "preview_project_move", { projectId: pid, startDate: "2030-01-14", predictedEndDate: "2030-04-05" });
    expect(preview.changes).toHaveLength(1);
    expect(preview).toMatchObject({ canApply: false, whoCanApply: DATE_RULE });
    const phasePreview = await toolOk(ctx, editor.key, "preview_phase_move", { phaseId: general, endDate: "2030-04-05" });
    expect(phasePreview).toMatchObject({ canApply: false, whoCanApply: DATE_RULE });

    expect(await refusal(editor.key, "apply_project_move", { projectId: pid, startDate: "2030-01-14", predictedEndDate: "2030-04-05" })).toBe(DATE_RULE);
    expect(await refusal(editor.key, "apply_phase_move", { phaseId: general, endDate: "2030-04-05" })).toBe(DATE_RULE);
    expect(await refusal(editor.key, "create_phase", { projectId: pid, name: "Later" })).toBe(
      "Only the project's owner (alex), a project admin or a system admin can add phases to this project. Ask one of them to add it.",
    );
    expect(await refusal(editor.key, "update_project", { projectId: pid, actualEndDate: "2030-03-01" })).toBe(DATE_RULE);
    expect(await projectDates(pid)).toEqual({ start_date: "2030-01-07", predicted_end_date: "2030-03-29" });
    expect(await phaseDates(general)).toEqual({ start_date: "2030-01-07", end_date: "2030-03-29" });
    expect(await value(ctx.db`SELECT COUNT(*) FROM project_phases WHERE project_id = ${pid}`)).toBe(1);

    // Everything else an editor can do stays available.
    expect((await toolOk(ctx, editor.key, "update_project", { projectId: pid, description: "Notes" })).project.description).toBe("Notes");
    expect((await toolOk(ctx, editor.key, "update_phase", { phaseId: general, name: "Build" })).phase.name).toBe("Build");
  });

  it("refuses an editor's phase dependency, and a project dependency only when it would shift dates", async () => {
    const p1 = await createPhase(ctx, alex.cookie, pid, "Design", "2030-01-07", "2030-01-18");
    const p2 = await createPhase(ctx, alex.cookie, pid, "Build", "2030-01-14", "2030-01-25");
    const p3 = await createPhase(ctx, alex.cookie, pid, "Ship", "2030-02-04", "2030-02-08");
    expect(await refusal(editor.key, "add_phase_dependency", { phaseId: p2, predecessorId: p1 })).toBe(DATE_RULE);
    expect(await value(ctx.db`SELECT COUNT(*) FROM phase_dependencies`)).toBe(0);
    expect(await phaseDates(p2)).toEqual({ start_date: "2030-01-14", end_date: "2030-01-25" });
    // Phase links are for those who reschedule, even when nothing would shift.
    expect(await refusal(editor.key, "add_phase_dependency", { phaseId: p3, predecessorId: p1 })).toBe(DATE_RULE);
    expect((await toolOk(ctx, alex.key, "add_phase_dependency", { phaseId: p3, predecessorId: p1 })).phaseChanges).toEqual([]);
    const p3Link = await value<number>(ctx.db`SELECT id FROM phase_dependencies WHERE target_phase_id = ${p3}`);
    expect(await refusal(editor.key, "remove_phase_dependency", { phaseId: p3, dependencyId: p3Link })).toBe(DATE_RULE);

    const beta = await createProject(ctx, alex.cookie, "Beta", "2030-02-01", "2030-02-28");
    await addMember(beta, editor, "editor");
    const message = await refusal(editor.key, "add_project_dependency", { projectId: beta, predecessorId: pid });
    expect(message).toBe(DATE_RULE);
    expect(await value(ctx.db`SELECT COUNT(*) FROM dependencies`)).toBe(0);

    // The owner may.
    const linked = await toolOk(ctx, alex.key, "add_project_dependency", { projectId: beta, predecessorId: pid });
    expect(linked.changes.map((c: { project: { id: number } }) => c.project.id)).toEqual([beta]);
    expect(await toolOk(ctx, alex.key, "add_phase_dependency", { phaseId: p2, predecessorId: p1 })).toMatchObject({ phaseChanges: [expect.objectContaining({ phaseId: p2 })] });
  });

  it("accepts the owner's, a project admin's and a system admin's date changes", async () => {
    await toolOk(ctx, alex.key, "apply_project_move", { projectId: pid, startDate: "2030-01-14", predictedEndDate: "2030-04-05" });
    expect(await projectDates(pid)).toEqual({ start_date: "2030-01-14", predicted_end_date: "2030-04-05" });
    await toolOk(ctx, padmin.key, "apply_project_move", { projectId: pid, startDate: "2030-01-21", predictedEndDate: "2030-04-12" });
    expect(await projectDates(pid)).toEqual({ start_date: "2030-01-21", predicted_end_date: "2030-04-12" });
    await toolOk(ctx, adminKey, "apply_phase_move", { phaseId: general, endDate: "2030-04-19" });
    expect((await phaseDates(general)).end_date).toBe("2030-04-19");
    const created = await toolOk(ctx, padmin.key, "create_phase", { projectId: pid, name: "Ship" });
    expect(created.phase).toMatchObject({ name: "Ship", startDate: null, endDate: null });
    // Scheduling a new phase needs both dates.
    expect(await refusal(padmin.key, "apply_phase_move", { phaseId: created.phase.id, startDate: "2030-04-22" })).toContain("give both a start and an end date");
    const scheduled = await toolOk(ctx, padmin.key, "apply_phase_move", { phaseId: created.phase.id, startDate: "2030-04-22", endDate: "2030-04-26" });
    expect(scheduled.batchId).toBeTruthy();
    expect(await phaseDates(created.phase.id)).toEqual({ start_date: "2030-04-22", end_date: "2030-04-26" });
    await toolOk(ctx, adminKey, "update_project", { projectId: pid, actualEndDate: "2030-04-26" });
  });

  it("lets the same editor set and clear reminders on their own tasks, on the Personal Board too", async () => {
    const task = await mkTask({ title: "Mine" }, editor.cookie);
    const set = await toolOk(ctx, editor.key, "update_task", { taskId: task.id, reminderAt: "2030-01-09T10:00" });
    expect(set.task.reminderAt).toBe("2030-01-09T10:00");
    expect((await toolOk(ctx, editor.key, "update_task", { taskId: task.id, reminderAt: null })).task.reminderAt).toBeNull();

    const board = await toolOk(ctx, editor.key, "get_my_board", {});
    const created = await toolOk(ctx, editor.key, "create_task", { projectId: board.projectId, phaseId: board.columns[0].id, title: "Personal", reminderAt: "2030-01-08T08:00" });
    expect(created.task.reminderAt).toBe("2030-01-08T08:00");
    expect((await toolOk(ctx, editor.key, "update_task", { taskId: created.task.id, reminderAt: "2030-01-09T08:00" })).task.reminderAt).toBe("2030-01-09T08:00");
    expect((await toolOk(ctx, editor.key, "update_task", { taskId: created.task.id, reminderAt: null })).task.reminderAt).toBeNull();
    // A Personal Board column needs no dates, so adding one is fine.
    expect((await toolOk(ctx, editor.key, "create_phase", { projectId: board.projectId, name: "Someday" })).phase.name).toBe("Someday");
  });
});

describe("the Team Board", () => {
  it("is read, written and searched through MCP, and a task is moved onto it", async () => {
    const board = await toolOk(ctx, editor.key, "get_team_board", {});
    expect(board.columns).toHaveLength(1);
    expect(board.tasks).toEqual([]);
    // Its columns are unscheduled, and anyone in the workspace can create tasks and columns there.
    const created = await toolOk(ctx, editor.key, "create_task", { projectId: board.projectId, phaseId: board.columns[0].id, title: "Zebra offsite" });
    expect(created.task.project.id).toBe(board.projectId);
    expect((await toolOk(ctx, editor.key, "create_phase", { projectId: board.projectId, name: "Doing" })).phase).toMatchObject({ name: "Doing" });

    const task = await mkTask({ title: "Move me" }, editor.cookie);
    const moved = await toolOk(ctx, editor.key, "move_to_team_board", { taskId: task.id });
    expect(moved.task.project.id).toBe(board.projectId);
    const after = await toolOk(ctx, editor.key, "get_team_board", {});
    expect(after.tasks.map((t: { title: string }) => t.title).sort()).toEqual(["Move me", "Zebra offsite"]);

    const found = await toolOk(ctx, editor.key, "search", { query: "zebra", scope: "team-board" });
    expect(found.tasks.map((t: { title: string }) => t.title)).toEqual(["Zebra offsite"]);
    expect((await toolOk(ctx, editor.key, "search", { query: "zebra", scope: "roadmap" })).tasks).toEqual([]);
  });
});

describe("attributed and auditable", () => {
  it("records the key on the audit rows and shows the change via the key's name", async () => {
    const task = await mkTask({}, editor.cookie);
    const result = await toolOk(ctx, editor.key, "update_task", { taskId: task.id, status: "in_progress" });
    const keyId = await value<number>(ctx.db`SELECT id FROM api_keys WHERE user_id = ${editor.id} ORDER BY id DESC LIMIT 1`);
    expect(await value(ctx.db`SELECT DISTINCT api_key_id FROM audit_log WHERE batch_id = ${result.batchId}`)).toBe(keyId);
    const activity = await toolOk(ctx, editor.key, "get_task_activity", { taskId: task.id });
    expect(activity.entries[0].text).toContain("via “Claude desktop”");
    const rest = await ok<{ entries: { viaKey: string | null }[] }>(req("GET", `/api/tasks/${task.id}/activity`, undefined, editor.cookie));
    expect(rest.entries[0]!.viaKey).toBe("Claude desktop");
  });

  it("can be undone from the app with the usual Undo", async () => {
    const task = await mkTask({}, editor.cookie);
    const updated = await toolOk(ctx, editor.key, "update_task", { taskId: task.id, status: "in_progress", title: "Renamed" });
    await ok(req("POST", `/api/audit/batches/${updated.batchId}/undo`, undefined, editor.cookie));
    expect(await ctx.db`SELECT title, status FROM tasks WHERE id = ${task.id}`).toEqual([{ title: "Build it", status: "todo" }]);

    const moved = await toolOk(ctx, alex.key, "apply_project_move", { projectId: pid, startDate: "2030-01-14", predictedEndDate: "2030-04-05" });
    await ok(req("POST", `/api/audit/batches/${moved.batchId}/undo`, undefined, alex.cookie));
    expect(await projectDates(pid)).toEqual({ start_date: "2030-01-07", predicted_end_date: "2030-03-29" });

    const archived = await toolOk(ctx, editor.key, "archive_task", { taskId: task.id });
    await ok(req("POST", `/api/audit/batches/${archived.batchId}/undo`, undefined, editor.cookie));
    expect(await value(ctx.db`SELECT archived_at FROM tasks WHERE id = ${task.id}`)).toBeNull();
  });

  it("raises the same notifications as the app", async () => {
    const created = await toolOk(ctx, alex.key, "create_task", { projectId: pid, phaseId: general, title: "For Sam", ownerId: sam.id });
    expect(created.approvalRequired).toBeUndefined();
    const inbox = await ok<{ notifications: { type: string; entityId: number }[] }>(req("GET", "/api/notifications", undefined, sam.cookie));
    expect(inbox.notifications).toEqual([expect.objectContaining({ type: "task_delegated", entityId: created.task.id })]);

    const marked = await toolOk(ctx, sam.key, "mark_notifications_read", { all: true });
    expect(marked.updated).toBe(1);
    expect((await toolOk(ctx, sam.key, "list_notifications", { unreadOnly: true })).unreadCount).toBe(0);
  });
});
