import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  DASHBOARD_UPCOMING_WORKING_DAYS,
  addDays,
  defaultCalendar,
  nextWorkingDay,
  type DashboardDTO,
  type PhaseListDTO,
  type ProjectDetailDTO,
  type TaskDTO,
} from "@powerscape/shared";
import { as, createOutsider, createProject, createUser, defaultWorkspaceId, setup, type TestContext } from "./helpers.js";
import { workspaceToday } from "../src/services/workspaceTime.js";

const PAST = "2000-01-01T09:00";
const FUTURE = "2999-01-01T09:00";

let ctx: TestContext;
type U = { cookie: string; id: number };
let ann: U, bob: U;
let alpha: number, beta: number;
let alphaPhase: number, betaPhase: number;

const get = async <T>(cookie: string, url: string) => (await as(ctx, cookie, { method: "GET", url })).json() as T;
const dash = (cookie: string, scope?: string) => get<DashboardDTO>(cookie, `/api/dashboard${scope ? `?scope=${scope}` : ""}`);

async function phaseOf(projectId: number) {
  return (await get<PhaseListDTO>(ctx.admin, `/api/projects/${projectId}/phases`)).phases[0]!.id;
}
async function addTask(projectId: number, phaseId: number, owner: number, title: string, extra: { status?: string; reminder?: string | null; priority?: string | null; pinned?: boolean; parent?: number } = {}) {
  const [row] = await ctx.db<{ id: number }[]>`
    INSERT INTO tasks (project_id, phase_id, owner_id, title, status, reminder_at, priority, is_pinned, parent_id)
    VALUES (${projectId}, ${phaseId}, ${owner}, ${title}, ${extra.status ?? "todo"}, ${extra.reminder ?? null},
            ${extra.priority ?? null}, ${extra.pinned ?? false}, ${extra.parent ?? null}) RETURNING id`;
  return row!.id;
}
async function addPhase(projectId: number, name: string, start: string | null, end: string | null) {
  const [row] = await ctx.db<{ id: number }[]>`
    INSERT INTO project_phases (project_id, name, start_date, end_date, order_index) VALUES (${projectId}, ${name}, ${start}, ${end}, 10) RETURNING id`;
  return row!.id;
}
const member = (projectId: number, userId: number) =>
  ctx.db`INSERT INTO project_members (project_id, user_id, role) VALUES (${projectId}, ${userId}, 'viewer')`;

beforeEach(async () => {
  ctx = await setup();
  ann = await createUser(ctx, "ann@example.com");
  bob = await createUser(ctx, "bob@example.com");
  alpha = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  beta = await createProject(ctx, ctx.admin, "Beta", "2030-01-07", "2030-03-29");
  [alphaPhase, betaPhase] = [await phaseOf(alpha), await phaseOf(beta)];
  await member(alpha, ann.id);
  await member(beta, bob.id);
});
afterEach(async () => {
  await ctx.app.close();
});

describe("GET /api/dashboard", () => {
  it("requires sign-in and rejects an unknown scope", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/dashboard" })).statusCode).toBe(401);
    expect((await as(ctx, ann.cookie, { method: "GET", url: "/api/dashboard?scope=everyone" })).statusCode).toBe(400);
    const d = await dash(ann.cookie);
    expect(d.scope).toBe("mine");
    expect(d.now).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });

  it("covers the user's own tasks and projects for mine, and everything for workspace", async () => {
    await addTask(alpha, alphaPhase, ann.id, "ann alpha");
    await addTask(beta, betaPhase, ann.id, "ann beta");
    await addTask(beta, betaPhase, bob.id, "bob beta");
    await addTask(alpha, alphaPhase, ann.id, "ann done", { status: "done" });
    const parent = await addTask(alpha, alphaPhase, bob.id, "bob parent");
    await addTask(alpha, alphaPhase, ann.id, "ann sub", { parent });
    // Backlog tasks count; Personal Board ones never do.
    const backlogTask = (await as(ctx, ann.cookie, { method: "POST", url: "/api/backlog/tasks", payload: { title: "ann backlog" } })).json() as TaskDTO;
    await ctx.db`UPDATE tasks SET owner_id = ${ann.id} WHERE id = ${backlogTask.id}`;
    const personal = (await get<ProjectDetailDTO>(ann.cookie, "/api/personal-project")).project.id;
    const personalPhase = (await get<PhaseListDTO>(ann.cookie, `/api/projects/${personal}/phases`)).phases[0]!.id;
    await addTask(personal, personalPhase, ann.id, "ann private");

    const mine = await dash(ann.cookie, "mine");
    expect(mine.tiles.openTasks).toBe(3);
    expect(mine.projects.map((p) => p.name)).toEqual(["Alpha"]);

    const all = await dash(ann.cookie, "workspace");
    expect(all.scope).toBe("workspace");
    expect(all.tiles.openTasks).toBe(5);
    expect(all.projects.map((p) => p.name).sort()).toEqual(["Alpha", "Beta"]);

    // Archived and completed projects drop out of the portfolio.
    await ctx.db`UPDATE projects SET status = 'completed' WHERE id = ${beta}`;
    expect((await dash(ann.cookie, "workspace")).projects.map((p) => p.name)).toEqual(["Alpha"]);
  });

  it("shows nothing of a workspace the user is not in", async () => {
    await addTask(alpha, alphaPhase, ann.id, "secret", { reminder: PAST });
    const out = await createOutsider(ctx, "out@example.com");
    const d = await dash(out.cookie, "workspace");
    expect(d.projects).toEqual([]);
    expect(d.needsYou).toEqual([]);
    expect(d.tiles.openTasks).toBe(0);
    const home = await defaultWorkspaceId(ctx);
    expect((await as(ctx, out.cookie, { method: "GET", url: `/api/dashboard?scope=workspace&workspaceId=${home}` })).statusCode).toBe(404);
  });

  it("orders Needs you by reason, pinned first, then reminder and id", async () => {
    const today = workspaceToday("UTC");
    // Pin the clock to this morning so a reminder at 23:59 is always still due today.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${today}T09:00:00.000Z`));
    onTestFinished(() => { vi.useRealTimers(); });
    const review = await addTask(alpha, alphaPhase, ann.id, "review", { status: "review" });
    const high = await addTask(alpha, alphaPhase, ann.id, "high", { priority: "high", reminder: FUTURE });
    const highPinned = await addTask(alpha, alphaPhase, ann.id, "high pinned", { priority: "high", pinned: true });
    const highReview = await addTask(alpha, alphaPhase, ann.id, "high review", { priority: "high", status: "review", reminder: "2998-01-01T09:00" });
    const dueToday = await addTask(alpha, alphaPhase, ann.id, "due today", { reminder: `${today}T23:59` });
    const late = await addTask(alpha, alphaPhase, ann.id, "late", { reminder: PAST, priority: "high" });
    const latePinned = await addTask(alpha, alphaPhase, ann.id, "late pinned", { reminder: "2001-01-01T09:00", pinned: true });
    await addTask(alpha, alphaPhase, ann.id, "plain", { reminder: FUTURE });
    await addTask(alpha, alphaPhase, ann.id, "done late", { status: "done", reminder: PAST });

    const d = await dash(ann.cookie);
    expect(d.needsYou.map((t) => t.id)).toEqual([latePinned, late, dueToday, highPinned, highReview, high, review]);
    expect(d.needsYou.map((t) => t.reason)).toEqual(["overdue", "overdue", "due_today", "high_priority", "high_priority", "high_priority", "in_review"]);
    expect(d.needsYouTotal).toBe(7);
    expect(d.tiles).toMatchObject({ openTasks: 8, overdueTasks: 2, dueTodayTasks: 1 });
    expect(d.needsYou[0]).toMatchObject({ projectName: "Alpha", ownerId: ann.id, ownerName: "ann", dueStatus: "overdue", blockedBy: null, phaseLocked: false, tags: [] });
  });

  it("fills blockers, the locked phase flag and tags", async () => {
    const later = await addPhase(alpha, "Later", "2030-02-04", "2030-03-29");
    await ctx.db`INSERT INTO phase_dependencies (source_phase_id, target_phase_id) VALUES (${alphaPhase}, ${later})`;
    const blocker = await addTask(alpha, alphaPhase, bob.id, "blocker");
    const waiting = await addTask(alpha, later, ann.id, "waiting", { status: "review" });
    await ctx.db`INSERT INTO task_blockers (blocker_task_id, blocked_task_id) VALUES (${blocker}, ${waiting})`;
    await ctx.db`INSERT INTO task_phase_blockers (task_id, phase_id) VALUES (${waiting}, ${betaPhase})`;
    await addTask(beta, betaPhase, bob.id, "beta open");
    await ctx.db`INSERT INTO tags (name, color, workspace_id) VALUES ('urgent', '#112233', ${await defaultWorkspaceId(ctx)})`;
    await ctx.db`INSERT INTO task_tags (task_id, tag_id) SELECT ${waiting}, id FROM tags WHERE name = 'urgent'`;

    const d = await dash(ann.cookie);
    const t = d.needsYou.find((x) => x.id === waiting)!;
    expect(t.phaseLocked).toBe(true);
    expect(t.blockedBy).toEqual([
      { kind: "task", id: blocker, title: "blocker" },
      { kind: "phase", id: betaPhase, title: "General" },
    ]);
    expect(t.tags).toMatchObject([{ name: "urgent", color: "#112233" }]);
    expect(d.tiles).toMatchObject({ blockedOnTask: 1, blockedOnPhase: 1 });

    // Done blockers no longer block.
    await ctx.db`UPDATE tasks SET status = 'done' WHERE id IN (${blocker}, (SELECT id FROM tasks WHERE title = 'beta open'))`;
    const after = await dash(ann.cookie);
    expect(after.needsYou.find((x) => x.id === waiting)).toMatchObject({ blockedBy: null, phaseLocked: false });
    expect(after.tiles).toMatchObject({ blockedOnTask: 0, blockedOnPhase: 0 });
  });

  it("puts the most at-risk projects first, with progress and the current phase", async () => {
    const lateP = await addPhase(beta, "Late phase", "2020-01-06", "2020-01-10");
    await addTask(beta, lateP, bob.id, "late open");
    await addTask(beta, lateP, bob.id, "late done", { status: "done" });
    const d = await dash(ann.cookie, "workspace");
    expect(d.projects.map((p) => p.name)).toEqual(["Beta", "Alpha"]);
    expect(d.projects[0]).toMatchObject({ escalation: "overdue", progress: { done: 1, total: 2, percent: 50 }, currentPhase: { id: lateP, name: "Late phase" } });
    expect(d.projects[1]).toMatchObject({ escalation: "on_track", startDate: "2030-01-07", endDate: "2030-03-29", currentPhase: null });
    expect(d.tiles.overduePhases).toBe(1);
  });

  it("lists starts and ends within the upcoming working days only", async () => {
    const today = workspaceToday("UTC");
    const start = nextWorkingDay(addDays(today, 1), defaultCalendar);
    const soon = await createProject(ctx, ctx.admin, "Soon", start, "2031-01-03");
    await member(soon, ann.id);
    const horizon = defaultCalendar.addWorkingDays(today, DASHBOARD_UPCOMING_WORKING_DAYS);
    const ends = await addPhase(soon, "Ends at horizon", start, horizon);
    await addPhase(soon, "Too far", defaultCalendar.addWorkingDays(today, DASHBOARD_UPCOMING_WORKING_DAYS + 1), "2031-01-03");
    const d = await dash(ann.cookie);
    expect(d.upcoming.map((u) => [u.kind, u.phaseName, u.date])).toEqual([
      ["project_start", null, start],
      ["phase_start", "General", start],
      ["phase_start", "Ends at horizon", start],
      ["phase_end", "Ends at horizon", horizon],
    ]);
    expect(d.upcoming[3]).toMatchObject({ projectId: soon, projectName: "Soon", phaseId: ends });
  });

  it("shows team load only to workspace admins", async () => {
    await addTask(alpha, alphaPhase, ann.id, "late", { reminder: PAST });
    for (let i = 0; i < 6; i++) await addTask(beta, betaPhase, bob.id, `b${i}`);
    expect((await dash(ann.cookie)).teamLoad).toBeNull();
    const load = (await dash(ctx.admin, "workspace")).teamLoad!;
    // Ann (1, overdue), Bob (6) and the admin (0): an average of 7 / 3.
    expect(load.averageOpen).toBe(2.3);
    expect(load.people).toEqual([
      { userId: bob.id, displayName: "bob", openTasks: 6, overdueTasks: 0 },
      { userId: ann.id, displayName: "ann", openTasks: 1, overdueTasks: 1 },
    ]);
  });

  it("counts unread notifications and lists recent schedule changes", async () => {
    const ws = await defaultWorkspaceId(ctx);
    const notify = (type: string, payload: Record<string, unknown>, createdAt = new Date().toISOString(), read = false) =>
      ctx.db`INSERT INTO notifications (user_id, type, entity_type, entity_id, payload, workspace_id, created_at, read_at)
             VALUES (${ann.id}, ${type}, 'project', ${alpha}, ${ctx.db.json(payload as never)}, ${ws}, ${createdAt}, ${read ? createdAt : null})`;
    const at = new Date(Date.now() - 60_000).toISOString();
    await notify("project_delayed", { projectId: alpha, projectName: "Alpha", oldEnd: "2030-03-25", newEnd: "2030-03-29", causeProjectId: beta, causeProjectName: "Beta" }, at);
    await notify("project_delayed", { projectId: beta, projectName: "Beta", oldEnd: "2030-03-28", newEnd: "2030-03-29", causeProjectId: beta, causeProjectName: "Beta" }, at, true);
    await notify("phase_unblocked", { projectId: alpha, projectName: "Alpha", phaseId: alphaPhase, phaseName: "General" });
    await notify("phase_overdue", { projectId: alpha, phaseId: alphaPhase }, new Date(Date.now() - 8 * 86_400_000).toISOString());
    await notify("comment_mention", { projectId: alpha, taskTitle: "x" });

    const d = await dash(ann.cookie);
    expect(d.tiles).toMatchObject({ unread: 4, unreadMentions: 1 });
    expect(d.moved.map((m) => m.kind)).toEqual(["phase_unblocked", "project_delayed", "project_delayed"]);
    expect(d.moved[0]).toMatchObject({ text: "“General” is ready to start", projectId: alpha, phaseId: alphaPhase, shifted: [] });
    const delayed = d.moved.find((m) => m.kind === "project_delayed" && m.projectId === alpha)!;
    expect(delayed.text).toBe("“Alpha” was pushed back");
    expect(delayed.shifted).toEqual(
      expect.arrayContaining([
        { projectId: alpha, projectName: "Alpha", days: 4 },
        { projectId: beta, projectName: "Beta", days: 1 },
      ]),
    );
  });
});
