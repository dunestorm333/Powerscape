import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  PhaseDTO,
  PhaseListDTO,
  PinnedTaskDTO,
  ProjectDetailDTO,
  ProjectListDTO,
  SearchResultsDTO,
  TaskDTO,
  TeamOverviewDTO,
} from "@powerscape/shared";
import { as, createProject, createUser, setup, type TestContext } from "./helpers.js";

type User = { cookie: string; id: number };
type Moved = TaskDTO & { batchId: string | null };

let ctx: TestContext;
let ann: User;
let bob: User;
let viewer: User;
let alpha: number;
let general: number;
let annBoard: ProjectDetailDTO;
let annPhase: number;

beforeEach(async () => {
  ctx = await setup();
  ann = await createUser(ctx, "ann@example.com");
  bob = await createUser(ctx, "bob@example.com");
  viewer = await createUser(ctx, "viewer@example.com");
  alpha = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  for (const [u, role] of [[ann, "editor"], [bob, "editor"], [viewer, "viewer"]] as const) {
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${alpha}/members`, payload: { userId: u.id, role } });
  }
  general = (await phases(alpha)).phases[0]!.id;
  annBoard = await board(ann);
  annPhase = (await phases(annBoard.project.id, ann)).phases[0]!.id;
});
afterEach(async () => {
  await ctx.app.close();
});

const json = async <T>(cookie: string, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown) => {
  const res = await as(ctx, cookie, { method, url, payload: payload as never });
  return { status: res.statusCode, body: res.json() as T };
};
const board = async (u: User) => (await json<ProjectDetailDTO>(u.cookie, "GET", "/api/personal-project")).body;
const phases = async (projectId: number, u: User | { cookie: string } = { cookie: ctx.admin }) =>
  (await json<PhaseListDTO>(u.cookie, "GET", `/api/projects/${projectId}/phases`)).body;
const phaseOf = async (projectId: number, phaseId: number, u: User | { cookie: string } = { cookie: ctx.admin }): Promise<PhaseDTO> =>
  (await phases(projectId, u)).phases.find((p) => p.id === phaseId)!;

async function mkTask(u: User, projectId: number, phaseId: number, extra: Record<string, unknown> = {}): Promise<TaskDTO> {
  const res = await json<{ task: TaskDTO }>(u.cookie, "POST", `/api/projects/${projectId}/tasks`, {
    phaseId,
    title: "T",
    startDate: "2030-01-08",
    dueDate: "2030-01-12",
    ...extra,
  });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return res.body.task;
}
const mine = (title: string, extra: Record<string, unknown> = {}, u = ann) => mkTask(u, annBoard.project.id, annPhase, { title, ...extra });
const road = (title: string, extra: Record<string, unknown> = {}, u = ann) => mkTask(u, alpha, general, { title, ...extra });
const getTask = async (id: number, cookie = ann.cookie) => (await json<TaskDTO>(cookie, "GET", `/api/tasks/${id}`)).body;
const toBoard = (id: number, payload: unknown = {}, u = ann) => json<Moved>(u.cookie, "POST", `/api/tasks/${id}/move-to-board`, payload);
const toRoadmap = (id: number, payload: unknown, u = ann) => json<Moved>(u.cookie, "POST", `/api/tasks/${id}/move-to-roadmap`, payload);
const undo = (batchId: string, u: { cookie: string } = ann) => json<unknown>(u.cookie, "POST", `/api/audit/batches/${batchId}/undo`);
const dest = (extra: Record<string, unknown> = {}) => ({ projectId: alpha, phaseId: general, startDate: "2030-02-01", dueDate: "2030-02-10", ...extra });
async function mkTag(name: string): Promise<number> {
  return (await json<{ id: number }>(ann.cookie, "POST", "/api/tags", { name, color: "#112233" })).body.id;
}
const order = async (projectId: number, phaseId: number, u: User | { cookie: string } = ann) =>
  (await phases(projectId, u)).tasks.filter((t) => t.phaseId === phaseId && t.parentId === null).sort((a, b) => a.orderIndex - b.orderIndex).map((t) => t.title);

describe("GET /api/personal-project", () => {
  it("creates the project with one General phase on first use and returns it again after", async () => {
    const first = await json<ProjectDetailDTO>(bob.cookie, "GET", "/api/personal-project");
    expect(first.status).toBe(200);
    expect(first.body.project).toMatchObject({ ownerId: bob.id, startDate: "2000-01-01", predictedEndDate: "2099-12-31", myRole: "editor" });
    expect(first.body.members).toEqual([]);
    expect(first.body.dependencies).toEqual([]);
    const second = (await board(bob)).project.id;
    expect(second).toBe(first.body.project.id);
    expect(second).not.toBe(annBoard.project.id);
    const list = await phases(second, bob);
    expect(list.phases.map((p) => p.name)).toEqual(["General"]);
    expect(ctx.db.prepare("SELECT COUNT(*) FROM projects WHERE personal_owner_id = ?").pluck().get(bob.id)).toBe(1);
  });

  it("needs a session", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/personal-project" })).statusCode).toBe(401);
  });

  it("matches GET /api/projects/:id for the owner", async () => {
    const res = await json<ProjectDetailDTO>(ann.cookie, "GET", `/api/projects/${annBoard.project.id}`);
    expect(res.body).toEqual(annBoard);
  });
});

describe("privacy", () => {
  it("gives everyone but the owner (admins too) 404 on every route of the personal project", async () => {
    const t = await mine("secret");
    const pid = annBoard.project.id;
    for (const who of [bob.cookie, ctx.admin]) {
      for (const [method, url, payload] of [
        ["GET", `/api/projects/${pid}`],
        ["GET", `/api/projects/${pid}/phases`],
        ["GET", `/api/projects/${pid}/tasks`],
        ["GET", `/api/projects/${pid}/members`],
        ["GET", `/api/audit?entityType=project&entityId=${pid}`],
        ["POST", `/api/projects/${pid}/phases`, { name: "x" }],
        ["POST", `/api/projects/${pid}/tasks`, { phaseId: annPhase, title: "x", startDate: "2030-01-01", dueDate: "2030-01-02" }],
        ["GET", `/api/tasks/${t.id}`],
        ["PATCH", `/api/tasks/${t.id}`, { title: "hax" }],
        ["DELETE", `/api/tasks/${t.id}`],
        ["PUT", `/api/tasks/${t.id}/tags`, { tagIds: [] }],
        ["PATCH", `/api/phases/${annPhase}`, { name: "hax" }],
        ["POST", `/api/tasks/${t.id}/move-to-board`, {}],
        ["POST", `/api/tasks/${t.id}/move-to-roadmap`, dest()],
      ] as const) {
        const res = await json<{ error: string }>(who, method, url, payload);
        expect([method, url, res.status]).toEqual([method, url, 404]);
      }
    }
    expect((await getTask(t.id)).title).toBe("secret");
  });

  it("is invisible to others when they use a roadmap project's phase id against it", async () => {
    // A task of Ann's board can't be reached by moving it from the roadmap side either.
    const t = await mine("secret");
    const res = await toRoadmap(t.id, dest(), bob);
    expect(res.status).toBe(404);
  });

  it("never shows it in the roadmap list, even to admins and with archived included", async () => {
    await mine("x");
    for (const who of [ann.cookie, ctx.admin]) {
      for (const q of ["", "?includeArchived=1"]) {
        const { body } = await json<ProjectListDTO>(who, "GET", `/api/projects${q}`);
        expect(body.projects.map((p) => p.id)).not.toContain(annBoard.project.id);
      }
    }
    expect((await json<ProjectListDTO>(ann.cookie, "GET", "/api/projects")).body.projects.map((p) => p.name)).toEqual(["Alpha"]);
  });

  it("can't be managed like a project, even by its owner", async () => {
    const pid = annBoard.project.id;
    expect((await json(ann.cookie, "PATCH", `/api/projects/${pid}`, { name: "Renamed" })).status).toBe(400);
    expect((await json(ann.cookie, "DELETE", `/api/projects/${pid}`)).status).toBe(400);
    expect((await json(ann.cookie, "POST", `/api/projects/${pid}/members`, { userId: bob.id, role: "viewer" })).status).toBe(403);
    expect((await json(ann.cookie, "POST", `/api/projects/${pid}/move`, { startDate: "2001-01-01", predictedEndDate: "2098-01-01" })).status).toBe(400);
    expect((await json(ann.cookie, "POST", `/api/projects/${alpha}/dependencies`, { predecessorId: pid })).status).toBe(400);
    expect((await json(ann.cookie, "POST", `/api/projects/${pid}/dependencies`, { predecessorId: alpha })).status).toBe(400);
    const second = (await json<PhaseDTO>(ann.cookie, "POST", `/api/projects/${pid}/phases`, { name: "Later" })).body;
    expect((await json(ann.cookie, "POST", `/api/phases/${second.id}/dependencies`, { predecessorId: annPhase })).status).toBe(400);
    expect((await board(ann)).project.name).toBe("My board");
  });
});

describe("core flows inside the personal project", () => {
  it("creates phases, tasks and sub-tasks; reclassifies; tags; completes; reorders; deletes", async () => {
    const pid = annBoard.project.id;
    const later = (await json<PhaseDTO>(ann.cookie, "POST", `/api/projects/${pid}/phases`, { name: "Later" })).body;
    expect(later.name).toBe("Later");
    const renamed = await json<PhaseDTO>(ann.cookie, "PATCH", `/api/phases/${later.id}`, { name: "Someday" });
    expect(renamed.body.name).toBe("Someday");

    const a = await mine("A", { dueDate: "2030-01-20" });
    const b = await mine("B");
    expect(a).toMatchObject({ projectId: pid, ownerId: ann.id, quadrant: "backlog", orderIndex: 0 });
    expect(b.orderIndex).toBe(1);

    const sub = await json<{ task: TaskDTO }>(ann.cookie, "POST", `/api/projects/${pid}/tasks`, { phaseId: annPhase, parentId: a.id, title: "sub" });
    expect(sub.status).toBe(201);
    expect(sub.body.task).toMatchObject({ parentId: a.id, startDate: a.startDate, dueDate: a.dueDate });

    // Reclassify: Do pins it, with the personal flag.
    expect((await json(ann.cookie, "PATCH", `/api/tasks/${a.id}`, { quadrant: "do" })).status).toBe(200);
    const pinned = (await json<PinnedTaskDTO[]>(ann.cookie, "GET", "/api/tasks/pinned")).body;
    expect(pinned.map((p) => [p.title, p.isPersonal])).toEqual([["A", true]]);
    expect((await json(ann.cookie, "PATCH", `/api/tasks/${a.id}`, { quadrant: "eliminate" })).status).toBe(200);
    expect((await json<PinnedTaskDTO[]>(ann.cookie, "GET", "/api/tasks/pinned")).body).toEqual([]);

    // Status, tags, ordering, dates.
    const done = await json<{ task: TaskDTO }>(ann.cookie, "PATCH", `/api/tasks/${b.id}`, { status: "in_progress" });
    expect(done.body.task.status).toBe("in_progress");
    const tag = await mkTag("home");
    const tagged = await json<TaskDTO>(ann.cookie, "PUT", `/api/tasks/${b.id}/tags`, { tagIds: [tag] });
    expect(tagged.body.tagIds).toEqual([tag]);
    expect((await json(ann.cookie, "PATCH", `/api/tasks/${b.id}`, { orderIndex: 0 })).status).toBe(200);
    expect(await order(pid, annPhase)).toEqual(["B", "A"]);
    const dated = await json<{ task: TaskDTO }>(ann.cookie, "PATCH", `/api/tasks/${b.id}`, { dueDate: "2031-06-01" });
    expect(dated.body.task.dueDate).toBe("2031-06-01");
    expect((await phaseOf(pid, annPhase, ann)).endDate).toBe("2031-06-01");
    expect((await json(ann.cookie, "PATCH", `/api/tasks/${a.id}`, { phaseId: later.id })).status).toBe(200);
    expect(await order(pid, later.id)).toEqual(["A"]);

    expect((await json(ann.cookie, "DELETE", `/api/tasks/${b.id}`)).status).toBe(200);
    expect((await json(ann.cookie, "DELETE", `/api/phases/${later.id}`)).status).toBe(409);
    expect((await json(ann.cookie, "DELETE", `/api/phases/${later.id}?moveTasksTo=${annPhase}`)).status).toBe(200);
    expect((await phases(pid, ann)).phases.map((p) => p.name)).toEqual(["General"]);
    expect(await order(pid, annPhase)).toEqual(["A"]);
  });

  it("undoes a change made there", async () => {
    const t = await mine("A");
    const res = await json<{ batchId: string }>(ann.cookie, "PATCH", `/api/tasks/${t.id}`, { title: "B" });
    expect((await undo(res.body.batchId)).status).toBe(200);
    expect((await getTask(t.id)).title).toBe("A");
  });

  it("can't delegate to someone else, who can't see the board", async () => {
    const t = await mine("A");
    const res = await json(ann.cookie, "PATCH", `/api/tasks/${t.id}`, { quadrant: "delegate", ownerId: bob.id });
    expect(res.status).toBe(400);
  });

  it("keeps the Pinned list to the owner's own board, with roadmap tasks flagged false", async () => {
    const mineT = await mine("mine", { dueDate: "2030-01-30" });
    const roadT = await road("road", { dueDate: "2030-01-20" });
    for (const t of [mineT, roadT]) await json(ann.cookie, "PATCH", `/api/tasks/${t.id}`, { quadrant: "do" });
    const pinned = (await json<PinnedTaskDTO[]>(ann.cookie, "GET", "/api/tasks/pinned")).body;
    expect(pinned.map((p) => [p.title, p.isPersonal])).toEqual([["road", false], ["mine", true]]);
    expect((await json<PinnedTaskDTO[]>(ctx.admin, "GET", "/api/tasks/pinned")).body).toEqual([]);
  });

  it("notifies the owner of an overdue personal task like any other", async () => {
    await mine("Late", { startDate: "2020-01-01", dueDate: "2020-01-02" });
    const { runOverdueCheck } = await import("../src/services/overdueJob.js");
    const result = runOverdueCheck(ctx.db);
    expect(result.notified).toHaveLength(1);
    expect(ctx.db.prepare("SELECT user_id FROM notifications WHERE type = 'task_overdue'").pluck().get()).toBe(ann.id);
  });
});

describe("exclusions", () => {
  it("keeps personal tasks out of the cross-project task list, even for admins", async () => {
    await mine("mine");
    const roadT = await road("road");
    for (const who of [ann.cookie, ctx.admin]) {
      expect((await json<TaskDTO[]>(who, "GET", "/api/tasks")).body.map((t) => t.id)).toEqual([roadT.id]);
    }
    // Asking for the board explicitly works for the owner only.
    expect((await json<TaskDTO[]>(ann.cookie, "GET", `/api/tasks?projectId=${annBoard.project.id}`)).body).toHaveLength(1);
    expect((await json(ctx.admin, "GET", `/api/tasks?projectId=${annBoard.project.id}`)).status).toBe(404);
  });

  it("excludes personal tasks from the team overview for everyone", async () => {
    await mine("p1");
    await mine("p2", { status: "done" });
    await road("r1");
    for (const who of [ann.cookie, ctx.admin]) {
      const { body } = await json<TeamOverviewDTO>(who, "GET", "/api/overview/team");
      const row = body.users.find((u) => u.userId === ann.id)!;
      expect(row).toMatchObject({ openTasks: 1, doneTasks: 0 });
      expect(row.openByProject.map((p) => p.projectName)).toEqual(["Alpha"]);
    }
  });

  it("finds personal tasks only for their owner, flagged, and never the project or its phase", async () => {
    const p = await mine("zebra chore");
    const r = await road("zebra roadmap");
    const find = async (cookie: string, q: string) => (await json<SearchResultsDTO>(cookie, "GET", `/api/search?q=${encodeURIComponent(q)}`)).body;
    const own = await find(ann.cookie, "zebra");
    expect(own.tasks.map((t) => [t.id, t.isPersonal]).sort()).toEqual([[p.id, true], [r.id, false]].sort());
    expect(own.tasks.find((t) => t.id === p.id)).toMatchObject({ projectId: annBoard.project.id, phaseId: annPhase });
    expect((await find(ann.cookie, "zebra")) as object).not.toHaveProperty("personalTasks");
    for (const who of [bob.cookie, ctx.admin]) expect((await find(who, "zebra")).tasks.map((t) => t.id)).toEqual([r.id]);
    for (const q of ["My board", "General"]) {
      const res = await find(ann.cookie, q);
      expect(res.projects.map((x) => x.id)).not.toContain(annBoard.project.id);
      expect(res.phases.map((x) => x.id)).not.toContain(annPhase);
    }
    expect((await find(ctx.admin, "My board")).projects).toEqual([]);
  });

  it("doesn't count the personal project towards deactivating its owner", async () => {
    const carol = await createUser(ctx, "carol@example.com");
    await board(carol);
    const res = await json(ctx.admin, "PATCH", `/api/users/${carol.id}`, { isActive: false });
    expect(res.status).toBe(200);
  });
});

describe("move to board", () => {
  it("moves a roadmap task to the end of the first phase and makes the caller its owner", async () => {
    await mine("existing");
    const t = await road("from roadmap", { ownerId: bob.id, status: "in_progress", quadrant: "do" });
    const tag = await mkTag("x");
    await json(ann.cookie, "PUT", `/api/tasks/${t.id}/tags`, { tagIds: [tag] });
    const res = await toBoard(t.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: t.id, projectId: annBoard.project.id, phaseId: annPhase, parentId: null, ownerId: ann.id, orderIndex: 1,
      status: "in_progress", quadrant: "do", tagIds: [tag], startDate: t.startDate, dueDate: t.dueDate,
    });
    expect(res.body.batchId).toEqual(expect.any(String));
    expect(await order(annBoard.project.id, annPhase)).toEqual(["existing", "from roadmap"]);
    // Gone from the roadmap, and Bob (no longer owner) can't reach it.
    expect((await phases(alpha)).tasks.map((x) => x.id)).not.toContain(t.id);
    expect((await json(bob.cookie, "GET", `/api/tasks/${t.id}`)).status).toBe(404);
  });

  it("can target a given phase of the board and rejects other phases", async () => {
    const second = (await json<PhaseDTO>(ann.cookie, "POST", `/api/projects/${annBoard.project.id}/phases`, { name: "Later" })).body;
    const a = await road("a");
    const res = await toBoard(a.id, { phaseId: second.id });
    expect(res.body).toMatchObject({ phaseId: second.id, orderIndex: 0 });
    const b = await road("b");
    expect((await toBoard(b.id, { phaseId: general })).status).toBe(400);
    expect((await toBoard(b.id, { phaseId: 999999 })).status).toBe(404);
    expect((await toBoard(b.id, { nope: 1 })).status).toBe(400);
  });

  it("creates the board on first use", async () => {
    const t = await road("t", {}, bob);
    const res = await toBoard(t.id, {}, bob);
    expect(res.status).toBe(200);
    expect(res.body.projectId).toBe((await board(bob)).project.id);
  });

  it("takes sub-tasks along (owner too) and recalculates the source phase end", async () => {
    const long = await road("long", { startDate: "2030-01-08", dueDate: "2030-03-01" });
    const keep = await road("keep", { startDate: "2030-01-08", dueDate: "2030-01-20" });
    const k1 = (await json<{ task: TaskDTO }>(ann.cookie, "POST", `/api/projects/${alpha}/tasks`, { phaseId: general, parentId: long.id, title: "k1", ownerId: bob.id })).body.task;
    const k2 = (await json<{ task: TaskDTO }>(ann.cookie, "POST", `/api/projects/${alpha}/tasks`, { phaseId: general, parentId: long.id, title: "k2", status: "done" })).body.task;
    expect((await phaseOf(alpha, general)).endDate).toBe("2030-03-01");
    const res = await toBoard(long.id);
    expect(res.status).toBe(200);
    const moved = (await phases(annBoard.project.id, ann)).tasks;
    for (const id of [k1.id, k2.id]) {
      expect(moved.find((t) => t.id === id)).toMatchObject({ projectId: annBoard.project.id, phaseId: annPhase, parentId: long.id, ownerId: ann.id });
    }
    expect(moved.find((t) => t.id === k2.id)!.status).toBe("done");
    expect((await phaseOf(alpha, general)).endDate).toBe("2030-01-20");
    expect((await phases(alpha)).tasks.map((t) => t.id)).toEqual([keep.id]);
  });

  it("turns a sub-task moved alone into a top-level task, leaving its parent", async () => {
    const parent = await road("parent");
    const sub = (await json<{ task: TaskDTO }>(ann.cookie, "POST", `/api/projects/${alpha}/tasks`, { phaseId: general, parentId: parent.id, title: "sub" })).body.task;
    const res = await toBoard(sub.id);
    expect(res.body).toMatchObject({ parentId: null, projectId: annBoard.project.id, ownerId: ann.id, startDate: parent.startDate, dueDate: parent.dueDate });
    expect((await phases(alpha)).tasks.map((t) => [t.id, t.parentId])).toEqual([[parent.id, null]]);
  });

  it("closes the order gap in the source phase", async () => {
    const [a, b, c] = [await road("a"), await road("b"), await road("c")];
    await toBoard(b.id);
    const left = (await phases(alpha)).tasks.sort((x, y) => x.orderIndex - y.orderIndex);
    expect(left.map((t) => [t.id, t.orderIndex])).toEqual([[a.id, 0], [c.id, 1]]);
  });

  it("drops the task's subscriber overrides", async () => {
    const t = await road("t");
    ctx.db.prepare("INSERT INTO task_subscribers (task_id, user_id, subscriber_role, is_excluded) VALUES (?, ?, 'cc', 0)").run(t.id, bob.id);
    await toBoard(t.id);
    expect(ctx.db.prepare("SELECT COUNT(*) FROM task_subscribers WHERE task_id = ?").pluck().get(t.id)).toBe(0);
  });

  it("needs editor access, and refuses tasks already on the board", async () => {
    const t = await road("t");
    expect((await toBoard(t.id, {}, viewer)).status).toBe(403);
    const outsider = await createUser(ctx, "outsider@example.com");
    expect((await toBoard(t.id, {}, outsider)).status).toBe(404);
    const own = await mine("own");
    expect((await toBoard(own.id)).status).toBe(400);
    expect((await json(ann.cookie, "POST", "/api/tasks/abc/move-to-board", {})).status).toBe(400);
  });

  it("is one audit batch and undo puts everything back (owner, sub-tasks, overrides, phase end)", async () => {
    const other = await road("other", { dueDate: "2030-01-15" });
    const t = await road("t", { ownerId: bob.id, dueDate: "2030-03-01" });
    const kid = (await json<{ task: TaskDTO }>(ann.cookie, "POST", `/api/projects/${alpha}/tasks`, { phaseId: general, parentId: t.id, title: "kid", ownerId: bob.id })).body.task;
    ctx.db.prepare("INSERT INTO task_subscribers (task_id, user_id, subscriber_role, is_excluded) VALUES (?, ?, 'cc', 0)").run(t.id, viewer.id);
    const res = await toBoard(t.id);
    const batch = res.body.batchId!;
    expect(ctx.db.prepare("SELECT COUNT(DISTINCT batch_id) FROM audit_log WHERE batch_id = ?").pluck().get(batch)).toBe(1);

    expect((await undo(batch)).status).toBe(200);
    const after = await getTask(t.id);
    expect(after).toMatchObject({ projectId: alpha, phaseId: general, ownerId: bob.id, parentId: null });
    expect(await getTask(kid.id)).toMatchObject({ projectId: alpha, parentId: t.id, ownerId: bob.id });
    expect(ctx.db.prepare("SELECT user_id FROM task_subscribers WHERE task_id = ?").pluck().all(t.id)).toEqual([viewer.id]);
    expect((await phaseOf(alpha, general)).endDate).toBe("2030-03-01");
    expect((await phases(alpha)).tasks.filter((x) => x.parentId === null).map((x) => x.id).sort()).toEqual([other.id, t.id].sort());
    expect((await phases(annBoard.project.id, ann)).tasks).toEqual([]);
    expect((await phaseOf(annBoard.project.id, annPhase, ann)).endDate).toBeNull();
  });

  it("recalculates a blocked successor when the last open task leaves", async () => {
    const second = (await json<PhaseDTO>(ann.cookie, "POST", `/api/projects/${alpha}/phases`, { name: "Next" })).body;
    await json(ann.cookie, "POST", `/api/phases/${second.id}/dependencies`, { predecessorId: general });
    const open = await road("open", { dueDate: "2030-01-12" });
    expect((await phaseOf(alpha, second.id)).isBlocked).toBe(true);
    const res = await toBoard(open.id);
    expect(res.status).toBe(200);
    expect((await phaseOf(alpha, second.id)).isBlocked).toBe(false);
    expect((await undo(res.body.batchId!)).status).toBe(200);
    expect((await phaseOf(alpha, second.id)).isBlocked).toBe(true);
  });
});

describe("move to roadmap", () => {
  it("moves a board task into a roadmap phase with the given dates and keeps owner, status, tags and quadrant", async () => {
    const tag = await mkTag("x");
    const t = await mine("t", { status: "review", quadrant: "do", description: "d" });
    await json(ann.cookie, "PUT", `/api/tasks/${t.id}/tags`, { tagIds: [tag] });
    const res = await toRoadmap(t.id, dest());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: t.id, projectId: alpha, phaseId: general, parentId: null, ownerId: ann.id, status: "review", quadrant: "do",
      description: "d", tagIds: [tag], startDate: "2030-02-01", dueDate: "2030-02-10", orderIndex: 0,
    });
    expect(res.body.batchId).toEqual(expect.any(String));
    expect((await phaseOf(alpha, general)).endDate).toBe("2030-02-10");
    expect((await phases(annBoard.project.id, ann)).tasks).toEqual([]);
    expect((await phaseOf(annBoard.project.id, annPhase, ann)).endDate).toBeNull();
    // Other members now see it like any roadmap task.
    expect((await json<TaskDTO>(bob.cookie, "GET", `/api/tasks/${t.id}`)).body.title).toBe("t");
  });

  it("appends after existing tasks, takes sub-tasks (with the new dates) and closes the board gap", async () => {
    await road("first");
    const a = await mine("a");
    const b = await mine("b");
    const kid = (await json<{ task: TaskDTO }>(ann.cookie, "POST", `/api/projects/${annBoard.project.id}/tasks`, { phaseId: annPhase, parentId: a.id, title: "kid" })).body.task;
    const res = await toRoadmap(a.id, dest());
    expect(res.body.orderIndex).toBe(1);
    expect(await getTask(kid.id)).toMatchObject({ projectId: alpha, phaseId: general, parentId: a.id, startDate: "2030-02-01", dueDate: "2030-02-10" });
    expect((await getTask(b.id)).orderIndex).toBe(0);
  });

  it("applies the roadmap's date rules: order, extends the phase end and project start, pushes dependents", async () => {
    const t = await mine("t");
    expect((await toRoadmap(t.id, dest({ startDate: "2030-02-10", dueDate: "2030-02-01" }))).status).toBe(400);
    expect((await getTask(t.id)).projectId).toBe(annBoard.project.id);

    const next = (await json<PhaseDTO>(ann.cookie, "POST", `/api/projects/${alpha}/phases`, { name: "Next" })).body;
    await json(ann.cookie, "POST", `/api/phases/${next.id}/dependencies`, { predecessorId: general });
    const follower = await mkTask(ann, alpha, next.id, { title: "follower", startDate: "2030-01-15", dueDate: "2030-01-20" });
    const res = await toRoadmap(t.id, dest({ startDate: "2029-12-20", dueDate: "2030-02-14" }));
    expect(res.status).toBe(200);
    expect((await phaseOf(alpha, general)).endDate).toBe("2030-02-14");
    expect((await getTask(follower.id)).startDate > "2030-02-14").toBe(true);
    expect((await json<ProjectDetailDTO>(ann.cookie, "GET", `/api/projects/${alpha}`)).body.project.startDate).toBe("2029-12-20");
  });

  it("is refused for another project's phase, a personal target, missing access and tasks not on the board", async () => {
    const t = await mine("t");
    const beta = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
    const betaPhase = (await phases(beta)).phases[0]!.id;
    expect((await toRoadmap(t.id, dest({ phaseId: betaPhase }))).status).toBe(400);
    expect((await toRoadmap(t.id, dest({ projectId: beta, phaseId: betaPhase }))).status).toBe(404);
    await json(ctx.admin, "POST", `/api/projects/${beta}/members`, { userId: ann.id, role: "viewer" });
    expect((await toRoadmap(t.id, dest({ projectId: beta, phaseId: betaPhase }))).status).toBe(403);
    expect((await toRoadmap(t.id, dest({ projectId: annBoard.project.id, phaseId: annPhase }))).status).toBe(400);
    expect((await toRoadmap(t.id, { projectId: alpha })).status).toBe(400);
    const roadT = await road("road");
    expect((await toRoadmap(roadT.id, dest())).status).toBe(400);
    const sub = (await json<{ task: TaskDTO }>(ann.cookie, "POST", `/api/projects/${annBoard.project.id}/tasks`, { phaseId: annPhase, parentId: t.id, title: "sub" })).body.task;
    expect((await toRoadmap(sub.id, dest())).status).toBe(400);
    expect((await getTask(t.id)).projectId).toBe(annBoard.project.id);
  });

  it("keeps the To do gate of a blocked phase", async () => {
    const next = (await json<PhaseDTO>(ann.cookie, "POST", `/api/projects/${alpha}/phases`, { name: "Next" })).body;
    await json(ann.cookie, "POST", `/api/phases/${next.id}/dependencies`, { predecessorId: general });
    await road("blocker");
    const started = await mine("started", { status: "in_progress" });
    const todo = await mine("todo");
    expect((await toRoadmap(started.id, dest({ phaseId: next.id }))).status).toBe(409);
    expect((await toRoadmap(todo.id, dest({ phaseId: next.id }))).status).toBe(200);
  });

  it("is one audit batch and undo returns the task and its sub-tasks to the board", async () => {
    const a = await mine("a", { startDate: "2030-01-08", dueDate: "2030-01-12" });
    const b = await mine("b");
    const kid = (await json<{ task: TaskDTO }>(ann.cookie, "POST", `/api/projects/${annBoard.project.id}/tasks`, { phaseId: annPhase, parentId: a.id, title: "kid" })).body.task;
    const res = await toRoadmap(a.id, dest({ startDate: "2029-12-01" }));
    const batch = res.body.batchId!;
    expect(ctx.db.prepare("SELECT COUNT(DISTINCT batch_id) FROM audit_log WHERE batch_id = ?").pluck().get(batch)).toBe(1);
    expect((await json<ProjectDetailDTO>(ann.cookie, "GET", `/api/projects/${alpha}`)).body.project.startDate).toBe("2029-12-01");

    expect((await undo(batch)).status).toBe(200);
    expect(await getTask(a.id)).toMatchObject({ projectId: annBoard.project.id, phaseId: annPhase, orderIndex: 0, startDate: "2030-01-08", dueDate: "2030-01-12" });
    expect(await getTask(kid.id)).toMatchObject({ projectId: annBoard.project.id, parentId: a.id });
    expect((await getTask(b.id)).orderIndex).toBe(1);
    expect((await phases(alpha)).tasks).toEqual([]);
    expect((await phaseOf(alpha, general)).endDate).toBeNull();
    expect((await json<ProjectDetailDTO>(ann.cookie, "GET", `/api/projects/${alpha}`)).body.project.startDate).toBe("2030-01-07");
    // Redo
    const redo = await json<{ batchId: string }>(ann.cookie, "POST", `/api/audit/batches/${batch}/undo`);
    expect(redo.status).toBe(409);
  });

  it("can't be undone by an admin, who can't see the board", async () => {
    const a = await mine("a");
    const res = await toRoadmap(a.id, dest());
    // Undo of a roadmap-bound batch needs editor access to both ends; the admin has none on the board.
    expect((await undo(res.body.batchId!, { cookie: ctx.admin })).status).toBe(404);
    expect((await getTask(a.id)).projectId).toBe(alpha);
  });

  it("round-trips: board -> roadmap -> board keeps tags and sub-tasks", async () => {
    const tag = await mkTag("round");
    const a = await mine("a");
    await json(ann.cookie, "PUT", `/api/tasks/${a.id}/tags`, { tagIds: [tag] });
    const kid = (await json<{ task: TaskDTO }>(ann.cookie, "POST", `/api/projects/${annBoard.project.id}/tasks`, { phaseId: annPhase, parentId: a.id, title: "kid" })).body.task;
    await toRoadmap(a.id, dest());
    const back = await toBoard(a.id);
    expect(back.body).toMatchObject({ projectId: annBoard.project.id, tagIds: [tag], ownerId: ann.id });
    expect(await getTask(kid.id)).toMatchObject({ projectId: annBoard.project.id, parentId: a.id });
  });
});
