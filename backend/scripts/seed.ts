/**
 * Fills a database with sample data: users, projects with phases and dependencies, and tasks
 * across statuses (some with reminders today or in the past) and pinned tasks. Every user's
 * password is "Password123". Dates are relative to today, so the data always looks current.
 *
 *   npm run seed -w @powerscape/backend                    # DATABASE_URL, or the Compose database
 *   npm run seed -w @powerscape/backend -- postgres://...  # another database
 *   npm run seed -w @powerscape/backend -- --force         # empty a database that has data first
 *   SEED_FORCE=1 npm run seed -w @powerscape/backend       # same, without the `--`
 *
 * npm swallows a bare `--force` (it is its own flag), so script arguments go after `--`.
 * Refuses to touch a database that already has users unless forced, which drops everything in
 * its public schema and builds it again from the migrations.
 */
import { defaultCalendar as cal, todayISO, type TaskStatus } from "@powerscape/shared";
import { DEVELOPMENT_DATABASE_URL } from "../src/config.js";
import { migrate, openDatabase, redact, single, type Sql } from "../src/db/postgres.js";
import { hashPassword, type UserRow } from "../src/services/authService.js";
import { addDependency } from "../src/services/moveService.js";
import { addPhaseDependency } from "../src/services/phaseDependencyService.js";
import { createPhase } from "../src/services/phaseService.js";
import { runReminderCheck } from "../src/services/reminderJob.js";
import { createBacklogTask } from "../src/services/backlogService.js";
import { addMember, createProject } from "../src/services/projectService.js";
import { setProjectSubscriber, setTaskSubscriber } from "../src/services/subscriberService.js";
import { createTask, updateTask } from "../src/services/taskService.js";

const PASSWORD = "Password123";

const args = process.argv.slice(2);
const force = args.includes("--force") || process.env.SEED_FORCE === "1";
const url = args.find((a) => !a.startsWith("--")) ?? process.env.DATABASE_URL ?? DEVELOPMENT_DATABASE_URL;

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

// ---- Users ----

const hash = await hashPassword(PASSWORD, 10);
const people = [
  { email: "admin@example.com", name: "Ada Admin", role: "admin" },
  { email: "bob@example.com", name: "Bob Builder", role: "member" },
  { email: "carol@example.com", name: "Carol Chen", role: "member" },
  { email: "dave@example.com", name: "Dave Diaz", role: "member" },
  { email: "erin@example.com", name: "Erin Evans", role: "member" },
] as const;
const users: { id: number; row: UserRow }[] = [];
for (const p of people) {
  const [row] = await sql<UserRow[]>`
    INSERT INTO users (email, display_name, password_hash, system_role) VALUES (${p.email}, ${p.name}, ${hash}, ${p.role})
    RETURNING *`;
  users.push({ id: row!.id, row: row! });
}
const [ada, bob, carol, dave, erin] = users as [(typeof users)[number], ...(typeof users)[number][]];
const admin = ada.row;

// ---- Projects ----

interface TaskSpec {
  title: string;
  /** Working days from today: the span the task fills in its phase (the phase's dates are derived from them) ... */
  start: number;
  /** ... and the working day (at 09:00) of its reminder, unless it is done. */
  due: number;
  owner: { id: number };
  status?: TaskStatus;
  /** Pinned for its owner (the sidebar list). */
  pinned?: boolean;
  description?: string;
  /** Sub-tasks: a title and whether it is done. */
  subtasks?: { title: string; done?: boolean }[];
}
interface PhaseSpec {
  name: string;
  tasks: TaskSpec[];
}
interface ProjectSpec {
  name: string;
  description: string;
  color: string;
  status: "planning" | "active";
  start: number;
  end: number;
  /** The project's single owner; defaults to the admin. Always an admin member, so leave them out of `members`. */
  owner?: { id: number };
  members: { user: { id: number }; role: "admin" | "editor" | "viewer" }[];
  phases: PhaseSpec[];
}

async function build(spec: ProjectSpec): Promise<{ projectId: number; phaseIds: number[] }> {
  const { id: projectId } = await createProject(sql, admin, {
    name: spec.name,
    description: spec.description,
    colorTag: spec.color,
    status: spec.status,
    startDate: day(spec.start),
    predictedEndDate: day(spec.end),
    ownerId: spec.owner?.id,
  });
  for (const m of spec.members) await addMember(sql, admin, projectId, m.user.id, m.role);

  const phaseIds: number[] = [];
  for (const [i, p] of spec.phases.entries()) {
    let id: number;
    if (i === 0) {
      // The project starts with a "General" phase: reuse it for the first phase.
      const [general] = await sql<{ id: number }[]>`
        UPDATE project_phases SET name = ${p.name}
        WHERE id = (SELECT id FROM project_phases WHERE project_id = ${projectId} ORDER BY order_index LIMIT 1)
        RETURNING id`;
      id = general!.id;
    } else {
      id = (await createPhase(sql, admin, projectId, { name: p.name })).id;
    }
    phaseIds.push(id);
    for (const t of p.tasks) {
      const parent = await createTask(sql, admin, projectId, {
        phaseId: id,
        title: t.title,
        description: t.description ?? "",
        ownerId: t.owner.id,
        status: t.status ?? "todo",
        reminderAt: t.status === "done" ? null : `${day(t.due)}T09:00`,
      });
      if (t.pinned) await updateTask(sql, admin, parent.task.id, { isPinned: true });
      for (const st of t.subtasks ?? []) {
        await createTask(sql, admin, projectId, {
          phaseId: id,
          parentId: parent.task.id,
          title: st.title,
          ownerId: t.owner.id,
          status: st.done ? "done" : "todo",
        });
      }
    }
    // A phase has its own dates: here they span its tasks.
    if (p.tasks.length > 0) {
      await sql`
        UPDATE project_phases
        SET start_date = ${day(Math.min(...p.tasks.map((t) => t.start)))}, end_date = ${day(Math.max(...p.tasks.map((t) => t.due)))}
        WHERE id = ${id}`;
    }
  }
  // Chain consecutive phases (finish -> start), after the tasks so no dates are pushed.
  for (let i = 1; i < phaseIds.length; i++) await addPhaseDependency(sql, admin, phaseIds[i]!, { predecessorId: phaseIds[i - 1]! });
  return { projectId, phaseIds };
}

const apollo = await build({
  name: "Apollo website relaunch",
  description: "Redesign and relaunch of the marketing website.",
  color: "#6366f1",
  status: "active",
  start: -20,
  end: 40,
  members: [
    { user: bob, role: "editor" },
    { user: carol, role: "editor" },
    { user: dave, role: "viewer" },
  ],
  phases: [
    {
      name: "Discovery",
      tasks: [
        { title: "Stakeholder interviews", start: -20, due: -14, owner: ada, status: "done", pinned: true },
        { title: "Audit existing content", start: -18, due: -10, owner: bob, status: "done" },
        { title: "Competitor review", start: -14, due: -6, owner: carol, status: "review", pinned: true },
        { title: "Write the brief", start: -12, due: -1, owner: ada, status: "in_progress", pinned: true, description: "Overdue: still waiting on sign-off." },
      ],
    },
    {
      name: "Design",
      tasks: [
        {
          title: "Wireframes",
          start: 0,
          due: 4,
          owner: carol,
          pinned: true,
          subtasks: [{ title: "Homepage" }, { title: "Pricing page" }, { title: "Contact page" }],
        },
        { title: "Visual design", start: 3, due: 10, owner: carol },
        { title: "Design review with stakeholders", start: 8, due: 10, owner: ada },
        { title: "Accessibility checklist", start: 5, due: 12, owner: bob },
      ],
    },
    {
      name: "Build",
      tasks: [
        { title: "Set up the CMS", start: 13, due: 18, owner: bob, pinned: true },
        { title: "Implement templates", start: 16, due: 28, owner: dave, subtasks: [{ title: "Article layout" }, { title: "Landing layout" }] },
        { title: "Migrate content", start: 20, due: 30, owner: bob },
        { title: "Performance pass", start: 29, due: 34, owner: dave },
      ],
    },
    {
      name: "Launch",
      tasks: [
        { title: "Launch checklist", start: 35, due: 38, owner: ada, pinned: true },
        { title: "Go live", start: 39, due: 40, owner: ada, pinned: true },
      ],
    },
  ],
});

const beacon = await build({
  name: "Beacon mobile app",
  description: "First release of the customer mobile app.",
  color: "#10b981",
  status: "active",
  start: -8,
  end: 55,
  owner: carol,
  members: [
    { user: dave, role: "editor" },
    { user: erin, role: "editor" },
  ],
  phases: [
    {
      name: "Prototype",
      tasks: [
        { title: "Clickable prototype", start: -8, due: -2, owner: erin, status: "done", pinned: true },
        { title: "Usability sessions", start: -3, due: 0, owner: carol, status: "in_progress", pinned: true, description: "Due today." },
        { title: "Summarise feedback", start: -1, due: 3, owner: erin },
      ],
    },
    {
      name: "Core features",
      tasks: [
        { title: "Sign in and onboarding", start: 4, due: 12, owner: dave, pinned: true },
        { title: "Offline sync", start: 8, due: 24, owner: dave, subtasks: [{ title: "Local cache", done: true }, { title: "Conflict handling" }] },
        { title: "Push notifications", start: 13, due: 22, owner: erin },
        { title: "Settings screen", start: 13, due: 18, owner: carol },
      ],
    },
    {
      name: "Beta",
      tasks: [
        { title: "Recruit beta testers", start: 25, due: 30, owner: carol },
        { title: "Fix beta bugs", start: 31, due: 48, owner: dave, pinned: true },
        { title: "Store listing", start: 40, due: 50, owner: erin },
        { title: "Release candidate", start: 51, due: 55, owner: carol, pinned: true },
      ],
    },
  ],
});

const helios = await build({
  name: "Helios data platform",
  description: "Consolidate reporting into one warehouse.",
  color: "#f59e0b",
  status: "planning",
  start: 20,
  end: 100,
  owner: bob,
  members: [{ user: erin, role: "editor" }],
  phases: [
    {
      name: "Requirements",
      tasks: [
        { title: "Collect reporting needs", start: 20, due: 28, owner: bob, pinned: true },
        { title: "Choose a warehouse", start: 25, due: 34, owner: erin },
        { title: "Old idea: build our own ETL", start: 25, due: 30, owner: bob },
      ],
    },
    {
      name: "Ingestion",
      tasks: [
        { title: "Connect the CRM", start: 35, due: 50, owner: erin },
        { title: "Connect billing", start: 45, due: 60, owner: bob },
      ],
    },
  ],
});

const archive = await build({
  name: "Intranet clean-up",
  description: "Finished last month: kept for reference.",
  color: "#94a3b8",
  status: "active",
  start: -60,
  end: -25,
  owner: erin,
  members: [],
  phases: [
    {
      name: "Clean-up",
      tasks: [
        { title: "Remove stale pages", start: -60, due: -45, owner: erin, status: "done" },
        { title: "Fix broken links", start: -50, due: -35, owner: erin, status: "done" },
        { title: "Archive old news", start: -40, due: -26, owner: ada, status: "done" },
      ],
    },
  ],
});
await sql`UPDATE projects SET status = 'completed', actual_end_date = ${day(-25)} WHERE id = ${archive.projectId}`;

// Project-level link: Helios waits for Beacon's Beta to wind down.
try {
  await addDependency(sql, admin, helios.projectId, { predecessorId: beacon.projectId });
} catch {
  // Dates already allow it or the engine pushed nothing: the link is optional sample data.
}

// ---- Subscribers ----
// Project subscribers are told about a project without being members; a task can add a
// subscriber of its own or exclude an inherited one. The owner can't also subscribe.

const taskId = async (projectId: number, title: string) =>
  (await sql<{ id: number }[]>`SELECT id FROM tasks WHERE project_id = ${projectId} AND title = ${title}`)[0]!.id;

await setProjectSubscriber(sql, admin, apollo.projectId, { userId: erin.id, role: "cc" });
await setProjectSubscriber(sql, admin, apollo.projectId, { userId: bob.id, role: "reviewer" });
await setProjectSubscriber(sql, admin, beacon.projectId, { userId: ada.id, role: "approver" });
await setProjectSubscriber(sql, admin, beacon.projectId, { userId: bob.id, role: "notify" });
await setProjectSubscriber(sql, admin, helios.projectId, { userId: ada.id, role: "approver" });
// Overrides: Carol must approve the design review, and Erin is dropped from the brief.
await setTaskSubscriber(sql, admin, await taskId(apollo.projectId, "Design review with stakeholders"), { userId: carol.id, isExcluded: false, role: "approver" });
await setTaskSubscriber(sql, admin, await taskId(apollo.projectId, "Write the brief"), { userId: erin.id, isExcluded: true });

// ---- Shared backlog ----
// Unscheduled tasks anyone can pick up; some have no owner.
for (const task of [
  { title: "Replace the office printer", ownerId: null },
  { title: "Write the Q3 retro notes", ownerId: ada.id },
  { title: "Check the analytics dashboard", ownerId: carol.id },
  { title: "Small fixes that never made a phase", ownerId: null },

]) {
  await createBacklogTask(sql, admin, task);
}

// ---- Notifications ----
// Tasks whose reminder has passed (e.g. "Write the brief") notify their owner, as the reminder job would.
await runReminderCheck(sql);

// ---- Summary ----

const count = async (table: string) => (await sql<{ n: number }[]>`SELECT COUNT(*) AS n FROM ${sql(table)}`)[0]!.n;
console.log(`Seeded ${redact(url)}`);
console.log(`  ${await count("users")} users, ${await count("projects")} projects, ${await count("project_phases")} phases, ${await count("tasks")} tasks`);
console.log(
  `  ${await count("subscribers")} project subscribers, ${await count("task_subscribers")} task overrides, ${await count("notifications")} notifications`,
);
console.log(`  Sign in with any of: ${people.map((p) => p.email).join(", ")}`);
console.log(`  Password for all: ${PASSWORD}`);
await sql.end();
