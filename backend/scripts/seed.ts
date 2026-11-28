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
import { listNotifications, markAllNotificationsRead, markNotification } from "../src/services/notificationService.js";
import { runReminderCheck } from "../src/services/reminderJob.js";
import type { SeedContext } from "./seed/context.js";
import { seedUsers, seedWorkspaces } from "./seed/steps/users.js";
import { seedTags } from "./seed/steps/tags.js";
import { seedProjects } from "./seed/steps/projects.js";
import { seedProjectLinks } from "./seed/steps/projectLinks.js";
import { seedPersonalBoards } from "./seed/steps/personalBoards.js";
import { seedBacklog } from "./seed/steps/backlog.js";
import { seedMarketing } from "./seed/steps/marketing.js";
import { seedPins } from "./seed/steps/pins.js";
import { PASSWORD, people, peopleKeys } from "./seed/data/people.js";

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

// ---- Boards, the Marketing workspace and pins ----

await seedPersonalBoards(ctx, tagTask);
await seedBacklog(ctx, tagTask);
await seedMarketing(ctx);
await seedPins(ctx);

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
