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
 *
 * This file only opens the database and runs the steps in seed/steps/ in order; the sample content
 * lives in seed/data/. Keep the step order: it fixes the sequence of random choices.
 */
import { defaultCalendar as cal, todayISO } from "@powerscape/shared";
import { DEVELOPMENT_DATABASE_URL } from "../src/config.js";
import { migrate, openDatabase, redact, single, type Sql } from "../src/db/postgres.js";
import type { SeedContext } from "./seed/context.js";
import { seedUsers, seedWorkspaces } from "./seed/steps/users.js";
import { seedTags } from "./seed/steps/tags.js";
import { seedProjects } from "./seed/steps/projects.js";
import { seedProjectLinks } from "./seed/steps/projectLinks.js";
import { seedPersonalBoards } from "./seed/steps/personalBoards.js";
import { seedBacklog } from "./seed/steps/backlog.js";
import { seedMarketing } from "./seed/steps/marketing.js";
import { seedPins } from "./seed/steps/pins.js";
import { seedAccess } from "./seed/steps/access.js";
import { seedNotifications } from "./seed/steps/notifications.js";
import { printSummary } from "./seed/summary.js";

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
const tags = await seedTags(ctx);

// ---- Projects ----

const built = await seedProjects(ctx, tags);
await seedProjectLinks(ctx, built);

// ---- Boards, the Marketing workspace and pins ----

await seedPersonalBoards(ctx, tags.tagTask);
await seedBacklog(ctx, tags.tagTask);
await seedMarketing(ctx);
await seedPins(ctx);

// ---- Access, notifications and the summary ----

const adminSession = await seedAccess(ctx);
await seedNotifications(ctx);
await printSummary(sql, url, adminSession);
await sql.end();
