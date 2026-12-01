import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ActivityEntryDTO, ArchiveDTO, PhaseListDTO, ProjectDetailDTO, TaskDTO } from "@powerscape/shared";
import type { TaskResultDTO } from "../src/services/taskService.js";
import {
  addUnscheduledPhase,
  as,
  callTool,
  createApiKey,
  createPhase,
  createProject,
  createUser,
  setup,
  toolOk,
  type TestContext,
} from "./helpers.js";

// Archiving a whole phase: it and its tasks leave every view, keep their state, and come back
// in place on restore. 2030-01-07 is a Monday.

type User = { cookie: string; id: number };
let ctx: TestContext;
let pid: number;
let general: number;
let editor: User;
let viewer: User;

beforeEach(async () => {
  ctx = await setup();
  editor = await createUser(ctx, "editor@example.com");
  viewer = await createUser(ctx, "viewer@example.com");
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  general = (await list()).phases[0]!.id;
  await call(ctx.admin, "POST", `/api/projects/${pid}/members`, { userId: editor.id, role: "editor" });
  await call(ctx.admin, "POST", `/api/projects/${pid}/members`, { userId: viewer.id, role: "viewer" });
});
afterEach(async () => {
  await ctx.app.close();
});

async function call(cookie: string, method: "GET" | "POST" | "DELETE" | "PATCH" | "PUT", url: string, payload?: unknown) {
  const res = await as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
  return { status: res.statusCode, body: res.body ? (JSON.parse(res.body) as any) : null };
}
async function list(cookie = ctx.admin, projectId = pid): Promise<PhaseListDTO> {
  return (await call(cookie, "GET", `/api/projects/${projectId}/phases`)).body as PhaseListDTO;
}
const archive = async (cookie = ctx.admin) => (await call(cookie, "GET", "/api/archive")).body as ArchiveDTO;
async function task(phaseId: number, title: string, extra: Record<string, unknown> = {}, cookie = ctx.admin): Promise<number> {
  const res = await call(cookie, "POST", `/api/projects/${pid}/tasks`, { phaseId, title, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as TaskResultDTO).task.id;
}
const row = async (id: number) => (await ctx.db<Record<string, unknown>[]>`SELECT * FROM tasks WHERE id = ${id}`)[0]!;
const archivePhase = (id: number, cookie = ctx.admin) => call(cookie, "POST", `/api/phases/${id}/archive`);
const restorePhase = (id: number, cookie = ctx.admin) => call(cookie, "POST", `/api/phases/${id}/restore`);

describe("archiving a phase", () => {
  it("takes it and its tasks off every view, then restores them exactly as they were", async () => {
    const build = await createPhase(ctx, ctx.admin, pid, "Build", "2030-02-04", "2030-02-15");
    const tag = (await call(ctx.admin, "POST", "/api/tags", { name: "Urgent", color: "#ff0000" })).body.id as number;
    const a = await task(build, "A", { ownerId: editor.id });
    await call(ctx.admin, "PUT", `/api/tasks/${a}/tags`, { tagIds: [tag] });
    await call(ctx.admin, "PATCH", `/api/tasks/${a}`, { status: "in_progress" });
    const kid = await task(build, "A child", { parentId: a });
    await call(ctx.admin, "PATCH", `/api/tasks/${kid}`, { status: "done" });
    const b = await task(build, "B");
    const before = { a: await row(a), kid: await row(kid), b: await row(b) };

    expect((await archivePhase(build)).status).toBe(200);
    expect((await list()).phases.map((p) => p.name)).toEqual(["General"]);
    expect((await call(ctx.admin, "GET", `/api/projects/${pid}/tasks`)).body).toEqual([]);
    const listed = await archive();
    expect(listed.phases).toMatchObject([
      { id: build, name: "Build", projectId: pid, projectName: "Alpha", place: "roadmap", taskCount: 2, startDate: "2030-02-04", endDate: "2030-02-15", canRestore: true, canDelete: true },
    ]);
    // Its tasks come back with it, so they aren't listed on their own.
    expect(listed.tasks).toEqual([]);

    expect((await restorePhase(build)).status).toBe(200);
    expect((await list()).phases.map((p) => [p.name, p.orderIndex, p.startDate])).toEqual([
      ["General", 0, "2030-01-07"],
      ["Build", 1, "2030-02-04"],
    ]);
    for (const [id, was] of [[a, before.a], [kid, before.kid], [b, before.b]] as const) {
      const now = await row(id);
      expect({ ...now, updated_at: null }).toEqual({ ...was, updated_at: null });
    }
    const task0 = ((await call(ctx.admin, "GET", `/api/projects/${pid}/tasks`)).body as TaskDTO[]).find((t) => t.id === a)!;
    expect(task0).toMatchObject({ status: "in_progress", ownerId: editor.id, tagIds: [tag] });
    expect((await archive()).phases).toEqual([]);
  });

  it("leaves tasks archived on their own archived after a restore, and they wait for the phase", async () => {
    const build = await createPhase(ctx, ctx.admin, pid, "Build", "2030-02-04", "2030-02-15");
    const early = await task(build, "Archived first");
    const kept = await task(build, "Kept");
    const parent = await task(build, "Parent");
    const lonelyKid = await task(build, "Lonely kid", { parentId: parent });
    await call(ctx.admin, "POST", `/api/tasks/${early}/archive`);
    await call(ctx.admin, "POST", `/api/tasks/${lonelyKid}/archive`);
    await archivePhase(build);

    const listed = await archive();
    expect(listed.phases.map((p) => [p.id, p.taskCount])).toEqual([[build, 2]]);
    expect(listed.tasks.map((t) => [t.id, t.phaseArchived]).sort()).toEqual([[early, true], [lonelyKid, true]].sort());
    // Neither kind can be restored without the phase.
    expect((await call(ctx.admin, "POST", `/api/tasks/${early}/restore`)).body.error).toMatch(/Restore the phase first/);
    expect((await call(ctx.admin, "POST", `/api/tasks/${kept}/restore`)).status).toBe(409);
    expect((await call(ctx.admin, "DELETE", `/api/tasks/${kept}/permanent`)).status).toBe(409);

    await restorePhase(build);
    const live = ((await call(ctx.admin, "GET", `/api/projects/${pid}/tasks`)).body as TaskDTO[]).map((t) => t.title).sort();
    expect(live).toEqual(["Kept", "Parent"]);
    expect((await archive()).tasks.map((t) => [t.id, t.phaseArchived]).sort()).toEqual([[early, false], [lonelyKid, false]].sort());
    expect((await call(ctx.admin, "POST", `/api/tasks/${early}/restore`)).status).toBe(200);
  });

  it("closes the gap in the phase order, and goes back to its place (or the end) on restore", async () => {
    const b = await addUnscheduledPhase(ctx, ctx.admin, pid, "B");
    const c = await addUnscheduledPhase(ctx, ctx.admin, pid, "C");
    await archivePhase(b);
    expect((await list()).phases.map((p) => [p.name, p.orderIndex])).toEqual([["General", 0], ["C", 1]]);
    // A new phase lands after the live ones.
    await addUnscheduledPhase(ctx, ctx.admin, pid, "D");
    expect((await list()).phases.map((p) => [p.name, p.orderIndex])).toEqual([["General", 0], ["C", 1], ["D", 2]]);
    // Reordering lists only the live phases.
    const d = (await list()).phases.find((p) => p.name === "D")!.id;
    expect((await call(ctx.admin, "POST", `/api/projects/${pid}/phases/reorder`, { phaseIds: [general, d, c] })).status).toBe(200);
    await restorePhase(b);
    expect((await list()).phases.map((p) => [p.name, p.orderIndex])).toEqual([["General", 0], ["B", 1], ["D", 2], ["C", 3]]);

    // With fewer phases than its old place, it goes to the end.
    await archivePhase(c);
    await archivePhase(d);
    await archivePhase(b);
    await restorePhase(c);
    expect((await list()).phases.map((p) => [p.name, p.orderIndex])).toEqual([["General", 0], ["C", 1]]);
  });

  it("drops out of its links while archived, and they count again (with auto-shift) on restore", async () => {
    const design = await createPhase(ctx, ctx.admin, pid, "Design", "2030-01-14", "2030-01-25");
    const build = await createPhase(ctx, ctx.admin, pid, "Build", "2030-01-28", "2030-02-08");
    expect((await call(ctx.admin, "POST", `/api/phases/${build}/dependencies`, { predecessorId: design })).status).toBe(201);
    await task(design, "Sketch");
    const blocked = async () => (await list()).phases.find((p) => p.id === build)!.isBlocked;
    expect(await blocked()).toBe(true);

    await archivePhase(design);
    expect(await blocked()).toBe(false);
    expect((await list()).dependencies).toEqual([]);
    // Build can now start earlier: nothing holds it.
    expect((await call(ctx.admin, "POST", `/api/phases/${build}/move`, { startDate: "2030-01-21", endDate: "2030-02-01" })).status).toBe(200);

    const restored = await restorePhase(design);
    expect(restored.status).toBe(200);
    expect(restored.body.phaseChanges).toMatchObject([{ phaseId: build, oldStart: "2030-01-21", newStart: "2030-01-28" }]);
    const after = await list();
    expect(after.dependencies).toMatchObject([{ sourcePhaseId: design, targetPhaseId: build }]);
    expect(after.phases.find((p) => p.id === design)).toMatchObject({ startDate: "2030-01-14", endDate: "2030-01-25" });
    expect(await blocked()).toBe(true);
  });

  it("frees tasks waiting on it, and holds them again when restored", async () => {
    const build = await createPhase(ctx, ctx.admin, pid, "Build", "2030-02-04", "2030-02-15");
    await task(build, "Open work");
    const waiting = await task(general, "Waits");
    expect((await call(ctx.admin, "POST", `/api/tasks/${waiting}/blockers`, { phaseId: build })).status).toBe(201);
    const ref = async () => ((await call(ctx.admin, "GET", `/api/projects/${pid}/tasks`)).body as TaskDTO[]).find((t) => t.id === waiting)!.blockedByPhases[0]!;
    expect((await ref()).done).toBe(false);
    await archivePhase(build);
    expect((await ref()).done).toBe(true);
    await restorePhase(build);
    expect((await ref()).done).toBe(false);
  });

  it("refuses changes to an archived phase until it is restored", async () => {
    const build = await addUnscheduledPhase(ctx, ctx.admin, pid, "Build");
    await archivePhase(build);
    expect((await archivePhase(build)).status).toBe(409);
    expect((await call(ctx.admin, "PATCH", `/api/phases/${build}`, { name: "X" })).status).toBe(409);
    expect((await call(ctx.admin, "POST", `/api/projects/${pid}/tasks`, { phaseId: build, title: "T" })).status).toBe(409);
    expect((await call(ctx.admin, "POST", `/api/phases/${build}/move`, { startDate: "2030-02-04", endDate: "2030-02-08" })).status).toBe(409);
    expect((await call(ctx.admin, "POST", `/api/phases/${general}/dependencies`, { predecessorId: build })).status).toBe(409);
    expect((await call(ctx.admin, "DELETE", `/api/phases/${build}`)).status).toBe(409);
    expect((await restorePhase(general)).status).toBe(409);
  });

  it("is for editors, like deleting a phase; deleting it for good is for project admins", async () => {
    const build = await addUnscheduledPhase(ctx, ctx.admin, pid, "Build");
    await task(build, "T");
    expect((await archivePhase(build, viewer.cookie)).status).toBe(403);
    expect((await archivePhase(build, editor.cookie)).status).toBe(200);
    expect((await archive(viewer.cookie)).phases).toMatchObject([{ id: build, canRestore: false, canDelete: false }]);
    expect((await archive(editor.cookie)).phases).toMatchObject([{ id: build, canRestore: true, canDelete: false }]);
    expect((await restorePhase(build, viewer.cookie)).status).toBe(403);
    expect((await call(editor.cookie, "DELETE", `/api/phases/${build}/permanent`)).status).toBe(403);
    expect((await call(ctx.admin, "DELETE", `/api/phases/${build}/permanent`)).status).toBe(204);
    expect((await archive()).phases).toEqual([]);
    expect(await ctx.db`SELECT 1 FROM project_phases WHERE id = ${build}`).toHaveLength(0);
    expect(await ctx.db`SELECT 1 FROM tasks WHERE phase_id = ${build}`).toHaveLength(0);
  });

  it("is one undoable batch, and shows in the project's activity", async () => {
    const build = await addUnscheduledPhase(ctx, ctx.admin, pid, "Build");
    const t = await task(build, "T");
    const res = await archivePhase(build);
    const log = (await call(ctx.admin, "GET", `/api/projects/${pid}/activity`)).body.entries as ActivityEntryDTO[];
    expect(log[0]!.changes).toContainEqual({ type: "phase_archived", phase: { id: build, name: "Build" } });

    expect((await call(ctx.admin, "POST", `/api/audit/batches/${res.body.batchId}/undo`)).status).toBe(200);
    expect((await list()).phases.map((p) => p.name)).toEqual(["General", "Build"]);
    expect((await row(t)).archived_at).toBeNull();

    const again = await archivePhase(build);
    const back = await restorePhase(build);
    const restoredLog = (await call(ctx.admin, "GET", `/api/projects/${pid}/activity`)).body.entries as ActivityEntryDTO[];
    expect(restoredLog[0]!.changes).toContainEqual({ type: "phase_restored", phase: { id: build, name: "Build" } });
    expect(again.status).toBe(200);
    expect(back.status).toBe(200);
  });

  it("keeps My board's last column, and takes an Unscheduled board column off the board", async () => {
    const my = ((await call(ctx.admin, "GET", "/api/personal-project")).body as ProjectDetailDTO).project.id;
    const columns = (await list(ctx.admin, my)).phases;
    for (const c of columns.slice(1)) expect((await archivePhase(c.id)).status).toBe(200);
    expect((await archivePhase(columns[0]!.id)).body.error).toMatch(/at least one column/);

    const board = ((await call(ctx.admin, "GET", "/api/team-board")).body as ProjectDetailDTO).project.id;
    const unscheduled = await addUnscheduledPhase(ctx, ctx.admin, pid, "Later");
    await task(unscheduled, "Someday");
    const onBoard = async () => (await list(ctx.admin, board)).phases.map((p) => p.name);
    expect(await onBoard()).toContain("Later");
    await archivePhase(unscheduled);
    expect(await onBoard()).not.toContain("Later");
    await restorePhase(unscheduled);
    expect(await onBoard()).toContain("Later");
  });
});

describe("archive_phase (MCP)", () => {
  it("archives and restores a phase, lists it in list_archived, and asks before archiving others' tasks", async () => {
    const key = await createApiKey(ctx, ctx.admin);
    const build = await addUnscheduledPhase(ctx, ctx.admin, pid, "Build");
    await task(build, "Mine");
    const archived = await toolOk(ctx, key, "archive_phase", { phaseId: build });
    expect(archived).toMatchObject({ phase: { id: build, name: "Build" }, archived: true });
    const listed = await toolOk(ctx, key, "list_archived", { kind: "phases" });
    expect(listed).not.toHaveProperty("tasks");
    expect(listed.phases.items).toMatchObject([{ id: build, name: "Build", taskCount: 1, canRestore: true }]);
    expect(listed.phases.items[0]).not.toHaveProperty("canDelete");
    expect(await toolOk(ctx, key, "archive_phase", { phaseId: build, restore: true })).toMatchObject({ restored: true });
    expect((await list()).phases.map((p) => p.name)).toContain("Build");

    // Another user's task in it: nothing happens until the user approves.
    await task(build, "Editor's", { ownerId: editor.id });
    const asked = await callTool(ctx, key, "archive_phase", { phaseId: build });
    expect(asked.structuredContent).toMatchObject({ approvalRequired: true, summary: { totalTasks: 1 } });
    expect((await list()).phases.map((p) => p.name)).toContain("Build");
    await toolOk(ctx, key, "archive_phase", { phaseId: build, confirmation: asked.structuredContent.confirmation });
    expect((await list()).phases.map((p) => p.name)).not.toContain("Build");
  });

  it("keeps editors to editing rights, and refuses an archived phase in other tools", async () => {
    const viewerKey = await createApiKey(ctx, viewer.cookie);
    const build = await addUnscheduledPhase(ctx, ctx.admin, pid, "Build");
    expect((await callTool(ctx, viewerKey, "archive_phase", { phaseId: build })).isError).toBe(true);
    const editorKey = await createApiKey(ctx, editor.cookie);
    await toolOk(ctx, editorKey, "archive_phase", { phaseId: build });
    const rename = await callTool(ctx, editorKey, "update_phase", { phaseId: build, name: "X" });
    expect(rename.isError).toBe(true);
    expect(rename.content[0]!.text).toMatch(/archived/);
  });
});
