/**
 * Fills a database with realistic sample data: eight people in two workspaces ("Default" with six
 * projects covering every lifecycle status, and a smaller "Marketing"), phases and dependencies, around 200 tasks (with sub-tasks and linked
 * tasks), tags, subscribers, personal boards, the shared backlog, invitations, sessions,
 * notifications and the audit history that comes with writing through the services.
 *
 * The content is deterministic: a fixed seed drives the only random choices (owners are fixed in
 * the specs, but tags, statuses and some dates are generated), so repeated runs produce the same
 * projects, titles and assignments. Dates are relative to today, so the data always looks current.
 * Every user's password is "Password123".
 *
 *   npm run seed                                           # from the repo root, uses DATABASE_URL or Compose
 *   npm run seed -w @powerscape/backend                    # the same script, the long way
 *   npm run seed -- --force                                # empty a database that has data first
 *   npm run seed -w @powerscape/backend -- postgres://user:password@localhost:5432/powerscape_test
 *   SEED_FORCE=1 npm run seed                              # same as --force, without argument forwarding
 *
 * npm swallows a bare `--force` (it is its own flag), so script arguments go after `--`.
 * It refuses to touch a database that already has users unless forced, which drops everything in
 * its public schema and builds it again from the migrations.
 */
import { defaultCalendar as cal, todayISO } from "@powerscape/shared";
import { DEVELOPMENT_DATABASE_URL } from "../src/config.js";
import { migrate, openDatabase, redact, single, type Sql } from "../src/db/postgres.js";
import { createInvitation, createSession, setInvitationGrants } from "../src/services/authService.js";
import { createBacklogTask } from "../src/services/backlogService.js";
import { listNotifications, markAllNotificationsRead, markNotification } from "../src/services/notificationService.js";
import { ensurePersonalProject } from "../src/services/personalBoardService.js";
import { schedulePhases } from "../src/services/phaseDependencyService.js";
import { createPhase } from "../src/services/phaseService.js";
import { addMember, createProject } from "../src/services/projectService.js";
import { runReminderCheck } from "../src/services/reminderJob.js";
import { createProjectTag, setProjectTags } from "../src/services/projectTagService.js";
import { createTag, setTaskTags } from "../src/services/tagService.js";
import { createTask, updateTask } from "../src/services/taskService.js";
import type { SeedContext } from "./seed/context.js";
import { seedUsers, seedWorkspaces } from "./seed/steps/users.js";
import { seedTags } from "./seed/steps/tags.js";
import { seedProjects } from "./seed/steps/projects.js";
import { seedProjectLinks } from "./seed/steps/projectLinks.js";
import { PASSWORD, people, peopleKeys } from "./seed/data/people.js";
import { backlogTasks, personalTasks } from "./seed/data/boards.js";

const DAY_MS = 24 * 60 * 60 * 1000;

const args = process.argv.slice(2);
const force = args.includes("--force") || process.env.SEED_FORCE === "1";
const url = args.find((a) => !a.startsWith("--")) ?? process.env.DATABASE_URL ?? DEVELOPMENT_DATABASE_URL;
if (/^postgres(?:ql)?:\/\/\.{3}$/.test(url)) {
  console.error('"postgres://..." is a placeholder. Pass a real connection string, e.g. postgres://user:password@localhost:5432/powerscape_test');
  process.exit(1);
}

const sql: Sql = await openDatabase(url, { max: 1 }).catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});
const { users: existingUsers } = await single(sql<{ users: number }[]>`SELECT COUNT(*) AS users FROM users`);
if (existingUsers > 0) {
  if (!force) {
    console.error(`${redact(url)} already has data. Replace it with "-- --force" (or SEED_FORCE=1), or pass another database URL.`);
    process.exit(1);
  }
  // Start over: drop everything, then apply the migrations again.
  await sql`DROP SCHEMA public CASCADE`;
  await sql`CREATE SCHEMA public`;
  await migrate(sql);
}
const today = todayISO();
/** The working day `n` days from today (negative: in the past). */
const day = (n: number) => cal.addWorkingDays(today, n);

// ---- Users, workspaces and tags ----

const { admin, person } = await seedUsers(sql);
const { defaultWorkspace, marketing } = await seedWorkspaces(sql, admin, person);
const ctx: SeedContext = { sql, admin, person, day, defaultWorkspace, marketing };
const { projectTagIds, tagTask } = await seedTags(ctx);

// ---- Projects ----

const built = await seedProjects(ctx, { projectTagIds, tagTask });
await seedProjectLinks(ctx, built);

// ---- Personal boards ----


for (const key of peopleKeys) {
  const user = person(key);
  const boardId = await ensurePersonalProject(sql, user.row);
  const [phase] = await sql<{ id: number }[]>`
    SELECT id FROM project_phases WHERE project_id = ${boardId} ORDER BY order_index, id LIMIT 1`;
  for (const task of personalTasks[key]) {
    const created = await createTask(sql, user.row, boardId, {
      phaseId: phase!.id,
      title: task.title,
      ownerId: user.id,
      status: task.status,
    });
    if (task.pinned) await updateTask(sql, user.row, created.task.id, { isPinned: true });
    await tagTask(user.row, created.task.id, task.tags, [], true);
  }
}

// A couple of boards have a second column for things that can wait.
for (const key of ["ada", "grace"] as const) {
  const user = person(key);
  const boardId = await ensurePersonalProject(sql, user.row);
  const someday = await createPhase(sql, user.row, boardId, { name: "Someday" });
  const title = key === "ada" ? "Learn the new analytics tool" : "Clean up the old component docs";
  const created = await createTask(sql, user.row, boardId, {
    phaseId: someday.id,
    title,
    ownerId: user.id,
    status: "todo",
  });
  await tagTask(user.row, created.task.id, key === "ada" ? ["data"] : ["design", "docs"], [], true);
}

// ---- Shared backlog ----

for (const task of backlogTasks) {
  const created = await createBacklogTask(sql, admin, defaultWorkspace, {
    title: task.title,
    ownerId: task.owner ? person(task.owner).id : null,
  });
  await tagTask(admin, created.id, task.tags);
}

// ---- The Marketing workspace ----
// A small second workspace: its own tags, one project and a short backlog.

{
  const carol = person("carol");
  await sql`UPDATE users SET current_workspace_id = ${marketing} WHERE id = ${carol.id}`;
  const brand = await createProjectTag(sql, carol.row, marketing, { name: "Brand", color: "#ec4899" });
  const campaign = await createTag(sql, carol.row, marketing, { name: "campaign", color: "#f59e0b" });
  const social = await createTag(sql, carol.row, marketing, { name: "social", color: "#3b82f6" });
  const launch = await createProject(sql, carol.row, {
    name: "Spring campaign",
    description: "The spring product campaign across email, social and the blog.",
    status: "active",
    startDate: day(-10),
    predictedEndDate: day(30),
  });
  await setProjectTags(sql, carol.row, launch.id, { tagIds: [brand.id] });
  await addMember(sql, carol.row, launch.id, person("grace").id, "editor");
  const plan = await createPhase(sql, carol.row, launch.id, { name: "Plan" });
  const run = await createPhase(sql, carol.row, launch.id, { name: "Run" });
  await schedulePhases(sql, carol.row, launch.id, {
    phases: [
      { id: plan.id, startDate: day(-10), endDate: day(5) },
      { id: run.id, startDate: day(6), endDate: day(30) },
    ],
  });
  for (const [phase, title, owner, tag] of [
    [plan, "Draft the campaign brief", "carol", campaign],
    [plan, "Pick the hero images", "grace", campaign],
    [run, "Schedule the social posts", "grace", social],
    [run, "Write the launch email", "carol", campaign],
  ] as const) {
    const task = await createTask(sql, carol.row, launch.id, { phaseId: phase.id, title, ownerId: person(owner).id });
    await setTaskTags(sql, carol.row, task.task.id, { tagIds: [tag.id] });
  }
  for (const title of ["Refresh the press kit", "Audit the newsletter list", "Plan the summer webinar"]) {
    const created = await createBacklogTask(sql, carol.row, marketing, { title });
    await setTaskTags(sql, carol.row, created.id, { tagIds: [social.id] });
  }
  await sql`UPDATE users SET current_workspace_id = ${defaultWorkspace} WHERE id = ${carol.id}`;
}

// ---- At least one pinned task per person ----
// Explicit pins above cover most people; this catches anyone a later edit left without one.

for (const key of peopleKeys) {
  const user = person(key);
  const [pinned] = await sql<{ id: number }[]>`
    SELECT t.id FROM tasks t JOIN projects p ON p.id = t.project_id
    WHERE t.owner_id = ${user.id} AND t.is_pinned AND t.status <> 'done' AND t.parent_id IS NULL
    LIMIT 1`;
  if (pinned) continue;
  const [candidate] = await sql<{ id: number; personal_owner_id: number | null }[]>`
    SELECT t.id, p.personal_owner_id FROM tasks t JOIN projects p ON p.id = t.project_id
    WHERE t.owner_id = ${user.id} AND t.parent_id IS NULL AND t.status <> 'done'
      AND p.status NOT IN ('completed', 'archived')
    ORDER BY t.project_id, t.phase_id, t.order_index, t.id LIMIT 1`;
  if (!candidate) continue;
  await updateTask(sql, candidate.personal_owner_id === user.id ? user.row : admin, candidate.id, { isPinned: true });
}

// ---- Invitations and sessions ----

const invitations = [
  { email: "ivy@example.com", workspaces: [{ workspaceId: defaultWorkspace, role: "member" as const }] },
  {
    email: "jules@example.com",
    workspaces: [
      { workspaceId: defaultWorkspace, role: "admin" as const },
      { workspaceId: marketing, role: "member" as const },
    ],
  },
  { email: "kai@example.com", workspaces: [{ workspaceId: marketing, role: "member" as const }] },
];
const invitationRows = [];
for (const invite of invitations) {
  const { row } = await createInvitation(sql, invite.email, "member", admin.id);
  await setInvitationGrants(sql, row.id, { workspaces: invite.workspaces, projects: [] });
  invitationRows.push(row);
}
// One already expired, as an older invite would be.
await sql`UPDATE invitations SET expires_at = ${new Date(Date.now() - 2 * DAY_MS).toISOString()} WHERE id = ${invitationRows[2]!.id}`;

// One live session per person (plus a second device for the admin), and one stale session.
const adminSession = await createSession(sql, admin.id);
for (const key of peopleKeys) {
  if (key !== "ada") await createSession(sql, person(key).id);
}
await createSession(sql, admin.id);
const bob = person("bob");
const expiredAt = new Date(Date.now() - 3 * DAY_MS);
await sql`
  INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at)
  VALUES (${"e".repeat(64)}, ${bob.id},
          ${new Date(expiredAt.getTime() - 7 * DAY_MS).toISOString()},
          ${expiredAt.toISOString()}, ${expiredAt.toISOString()})`;

// ---- Notifications ----
// Let the reminder job fire for the open tasks whose reminder has passed or is close.

await runReminderCheck(sql);

// A mixed inbox: most people keep a few unread, Hank has read everything.
for (const key of peopleKeys) {
  const user = person(key);
  if (key === "hank") {
    await markAllNotificationsRead(sql, user.row);
    continue;
  }
  const page = await listNotifications(sql, user.row, { unreadOnly: false, limit: 200 });
  for (const notification of page.notifications) {
    if (notification.id % 3 === 0) await markNotification(sql, user.row, notification.id, true);
  }
}

// ---- Summary ----

const count = async (table: string) => (await sql<{ n: number }[]>`SELECT COUNT(*) AS n FROM ${sql(table)}`)[0]!.n;
const [taskStats] = await sql<{ total: number; subtasks: number; top: number }[]>`
  SELECT COUNT(*) AS total,
         COUNT(*) FILTER (WHERE parent_id IS NOT NULL) AS subtasks,
         COUNT(*) FILTER (WHERE parent_id IS NULL) AS top
  FROM tasks`;
const [projectStats] = await sql<{ real: number; personal: number; backlog: number }[]>`
  SELECT COUNT(*) FILTER (WHERE personal_owner_id IS NULL AND NOT is_backlog) AS real,
         COUNT(*) FILTER (WHERE personal_owner_id IS NOT NULL) AS personal,
         COUNT(*) FILTER (WHERE is_backlog) AS backlog
  FROM projects`;
const [notificationStats] = await sql<{ total: number; unread: number }[]>`
  SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE read_at IS NULL) AS unread FROM notifications`;
const [invitationStats] = await sql<{ pending: number; expired: number }[]>`
  SELECT COUNT(*) FILTER (WHERE accepted_at IS NULL AND expires_at > now()) AS pending,
         COUNT(*) FILTER (WHERE accepted_at IS NULL AND expires_at <= now()) AS expired
  FROM invitations`;
const [sessionStats] = await sql<{ active: number; expired: number }[]>`
  SELECT COUNT(*) FILTER (WHERE expires_at > now()) AS active,
         COUNT(*) FILTER (WHERE expires_at <= now()) AS expired
  FROM sessions`;

console.log(`Seeded ${redact(url)}`);
console.log(
  `  ${peopleKeys.length} users, ${projectStats!.real} projects (+${projectStats!.personal} personal boards, ${projectStats!.backlog} shared backlog)`,
);
console.log(
  `  ${taskStats!.top} tasks and ${taskStats!.subtasks} sub-tasks across ${await count("project_phases")} phases, ${await count("phase_dependencies")} phase links`,
);
console.log(
  `  ${await count("tags")} tags on ${await count("task_tags")} task/tag pairs, ${await count("dependencies")} project links`,
);
console.log(
  `  ${await count("subscribers")} project subscribers, ${await count("task_subscribers")} task overrides, ${await count("audit_log")} audit entries`,
);
console.log(
  `  ${notificationStats!.total} notifications (${notificationStats!.unread} unread), ${await count("task_alerts_sent")} reminder alerts`,
);
console.log(
  `  ${invitationStats!.pending} pending invitations (${invitationStats!.expired} expired), ${sessionStats!.active} live sessions (${sessionStats!.expired} stale)`,
);
console.log(`  Sign in with any of: ${peopleKeys.map((key) => people[key].email).join(", ")}`);
console.log(`  Password for all: ${PASSWORD}`);
console.log(`  Admin session cookie (to skip sign-in): ps_session=${adminSession}`);
await sql.end();
