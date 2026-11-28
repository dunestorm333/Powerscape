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
import {
  defaultCalendar as cal,
  todayISO,
  type ProjectRole,
  type SubscriberRole,
  type TaskStatus,
} from "@powerscape/shared";
import { DEVELOPMENT_DATABASE_URL } from "../src/config.js";
import { migrate, openDatabase, redact, single, type Sql } from "../src/db/postgres.js";
import {
  createInvitation,
  createSession,
  hashPassword,
  setInvitationGrants,
  type UserRow,
} from "../src/services/authService.js";
import { addMember as addWorkspaceMember, createWorkspace, ensureDefaultWorkspace } from "../src/services/workspaceService.js";
import { createBacklogTask } from "../src/services/backlogService.js";
import { linkSubtasks } from "../src/services/linkedSubtasksService.js";
import { addDependency } from "../src/services/moveService.js";
import { listNotifications, markAllNotificationsRead, markNotification } from "../src/services/notificationService.js";
import { ensurePersonalProject } from "../src/services/personalBoardService.js";
import { addPhaseDependency, schedulePhases } from "../src/services/phaseDependencyService.js";
import { createPhase } from "../src/services/phaseService.js";
import { addMember, createProject, updateProject } from "../src/services/projectService.js";
import { runReminderCheck } from "../src/services/reminderJob.js";
import { setProjectSubscriber, setTaskSubscriber } from "../src/services/subscriberService.js";
import { createProjectTag, setProjectTags } from "../src/services/projectTagService.js";
import { createTag, setTaskTags } from "../src/services/tagService.js";
import { createTask, updateTask } from "../src/services/taskService.js";

const PASSWORD = "Password123";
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

// ---- Deterministic randomness ----

/** mulberry32: small, fast and stable across Node versions, so the sample data never drifts. */
function createRandom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = createRandom(20261107);
const chance = (probability: number) => random() < probability;
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;

// ---- Users ----

interface Person {
  email: string;
  name: string;
  role: "global_admin" | "member";
  /** Admin of the "Default" workspace (everyone is at least a member of it). */
  defaultAdmin?: boolean;
}
type PersonKey = "ada" | "bob" | "carol" | "dave" | "erin" | "frank" | "grace" | "hank";

const people: Record<PersonKey, Person> = {
  ada: { email: "admin@example.com", name: "Ada Admin", role: "global_admin" },
  bob: { email: "bob@example.com", name: "Bob Builder", role: "member", defaultAdmin: true },
  carol: { email: "carol@example.com", name: "Carol Chen", role: "member" },
  dave: { email: "dave@example.com", name: "Dave Diaz", role: "member" },
  erin: { email: "erin@example.com", name: "Erin Evans", role: "member" },
  frank: { email: "frank@example.com", name: "Frank Fischer", role: "member" },
  grace: { email: "grace@example.com", name: "Grace Gupta", role: "member" },
  hank: { email: "hank@example.com", name: "Hank Hughes", role: "member" },
};
const peopleKeys = Object.keys(people) as PersonKey[];
const users = new Map<PersonKey, { id: number; row: UserRow }>();
const hash = await hashPassword(PASSWORD, 10);
for (const key of peopleKeys) {
  const p = people[key];
  const [row] = await sql<UserRow[]>`
    INSERT INTO users (email, display_name, password_hash, system_role)
    VALUES (${p.email}, ${p.name}, ${hash}, ${p.role})
    RETURNING *`;
  users.set(key, { id: row!.id, row: row! });
}
const admin = users.get("ada")!.row;
const person = (key: PersonKey) => users.get(key)!;

// ---- Workspaces ----
// Everyone works in "Default"; a few people also belong to "Marketing", where Carol is the admin.

const defaultWorkspace = await ensureDefaultWorkspace(sql);
for (const key of peopleKeys) {
  const role = key === "ada" || people[key].defaultAdmin ? "admin" : "member";
  await sql`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${defaultWorkspace}, ${person(key).id}, ${role})`;
}
const marketing = (await createWorkspace(sql, admin, "Marketing")).id;
for (const [key, role] of [["carol", "admin"], ["grace", "member"], ["erin", "member"]] as const) {
  await addWorkspaceMember(sql, admin, marketing, person(key).id, role);
}
// Creating "Marketing" switched the admin to it; everyone starts in "Default".
await sql`UPDATE users SET current_workspace_id = ${defaultWorkspace}`;

// ---- Tags ----

const TAGS = [
  { key: "design", name: "design", color: "#8b5cf6" },
  { key: "frontend", name: "frontend", color: "#3b82f6" },
  { key: "backend", name: "backend", color: "#0ea5e9" },
  { key: "api", name: "api", color: "#06b6d4" },
  { key: "mobile", name: "mobile", color: "#10b981" },
  { key: "data", name: "data", color: "#f59e0b" },
  { key: "infra", name: "infra", color: "#64748b" },
  { key: "security", name: "security", color: "#ef4444" },
  { key: "accessibility", name: "accessibility", color: "#ec4899" },
  { key: "performance", name: "performance", color: "#f97316" },
  { key: "research", name: "research", color: "#14b8a6" },
  { key: "bug", name: "bug", color: "#dc2626" },
  { key: "content", name: "content", color: "#a855f7" },
  { key: "docs", name: "docs", color: "#84cc16" },
  { key: "ops", name: "ops", color: "#78716c" },
  { key: "tech-debt", name: "tech debt", color: "#71717a" },
] as const;
type TagKey = (typeof TAGS)[number]["key"];

const PROJECT_TAGS = [
  { name: "Product", color: "#6366f1" },
  { name: "Platform", color: "#10b981" },
  { name: "Growth", color: "#f59e0b" },
  { name: "Design", color: "#8b5cf6" },
  { name: "Internal", color: "#94a3b8" },
  { name: "Operations", color: "#78716c" },
] as const;
const projectTagIds = new Map<string, number>();
for (const tag of PROJECT_TAGS) projectTagIds.set(tag.name, (await createProjectTag(sql, admin, defaultWorkspace, tag)).id);
const tagIds = new Map<TagKey, number>();
for (const tag of TAGS) tagIds.set(tag.key, (await createTag(sql, admin, defaultWorkspace, { name: tag.name, color: tag.color })).id);
const extraTags = ["bug", "docs", "tech-debt", "performance", "security"] as const;

/** Each person's personal tags for My board, made on first use with the workspace tag's name and colour. */
const personalTagIds = new Map<string, number>();
async function personalTag(owner: UserRow, key: TagKey): Promise<number | undefined> {
  const id = `${owner.id}:${key}`;
  const tag = TAGS.find((t) => t.key === key);
  if (!tag) return undefined;
  if (!personalTagIds.has(id)) {
    personalTagIds.set(id, (await createTag(sql, owner, null, { name: tag.name, color: tag.color, scope: "personal" })).id);
  }
  return personalTagIds.get(id);
}

/**
 * Attaches a phase's tags plus anything the task asks for, with one extra tag now and then. On
 * My board (`personal`) the tags are the actor's personal ones.
 */
async function tagTask(actor: UserRow, taskId: number, tags: readonly TagKey[], extra: readonly TagKey[] = [], personal = false): Promise<void> {
  const keys = new Set<TagKey>([...tags, ...extra]);
  if (extra.length === 0 && chance(0.2)) keys.add(pick(extraTags));
  const ids: number[] = [];
  for (const key of keys) {
    const id = personal ? await personalTag(actor, key) : tagIds.get(key);
    if (id !== undefined) ids.push(id);
  }
  if (ids.length > 0) await setTaskTags(sql, actor, taskId, { tagIds: ids });
}

// ---- Project content ----

interface SubTaskSpec {
  title: string;
  done?: boolean;
}
interface TaskSpec {
  title: string;
  owner: PersonKey;
  /** Explicit statuses are only used for the few tasks that are mid-flight today. */
  status?: TaskStatus;
  pinned?: boolean;
  description?: string;
  tags?: TagKey[];
  /** Working days from today, overriding the generated span inside the phase. */
  start?: number;
  due?: number;
  subtasks?: SubTaskSpec[];
  /** Adds a second task with this title next to it and links the two (they share the sub-task list). */
  linkAs?: string;
  linkOwner?: PersonKey;
  linkTags?: TagKey[];
}
interface PhaseSpec {
  name: string;
  description?: string;
  start: number;
  end: number;
  tags: TagKey[];
  tasks: TaskSpec[];
}
interface ProjectSpec {
  key: string;
  name: string;
  description: string;
  /** Project tag names; the first is the primary tag. */
  tags: string[];
  status: "planning" | "active" | "completed" | "archived";
  start: number;
  end: number;
  actualEnd?: number;
  owner: PersonKey;
  members: { person: PersonKey; role: ProjectRole }[];
  subscribers: { person: PersonKey; role: SubscriberRole }[];
  phases: PhaseSpec[];
}

const projects: ProjectSpec[] = [
  {
    key: "apollo",
    name: "Apollo website relaunch",
    description: "Redesign and relaunch of the marketing website, from discovery through launch.",
    tags: ["Product"],
    status: "active",
    start: -30,
    end: 45,
    owner: "ada",
    members: [
      { person: "bob", role: "editor" },
      { person: "carol", role: "editor" },
      { person: "dave", role: "viewer" },
      { person: "grace", role: "editor" },
      { person: "hank", role: "editor" },
    ],
    subscribers: [
      { person: "erin", role: "cc" },
      { person: "frank", role: "reviewer" },
    ],
    phases: [
      {
        name: "Discovery",
        description: "Interviews, audits and the brief.",
        start: -30,
        end: -19,
        tags: ["research", "content"],
        tasks: [
          { title: "Kick-off workshop", owner: "ada", status: "done" },
          { title: "Stakeholder interviews", owner: "bob", status: "done" },
          { title: "Audit analytics and drop-off", owner: "carol", status: "done" },
          { title: "Competitor review", owner: "carol", status: "done" },
          { title: "Content inventory", owner: "erin", status: "done" },
          { title: "Personas and journeys", owner: "bob", status: "done" },
          {
            title: "Write the creative brief",
            owner: "ada",
            status: "done",
            description: "Sign-off came in late; the brief is still the thing everyone quotes.",
          },
          { title: "Sign-off on scope", owner: "ada", status: "done" },
        ],
      },
      {
        name: "Design",
        description: "Structure, visuals and a tested prototype.",
        start: -18,
        end: -4,
        tags: ["design", "frontend", "accessibility"],
        tasks: [
          { title: "Information architecture", owner: "carol", status: "done" },
          {
            title: "Wireframes",
            owner: "carol",
            status: "done",
            linkAs: "Wireframes — mobile breakpoints",
            linkOwner: "grace",
            linkTags: ["design", "mobile"],
            subtasks: [
              { title: "Homepage", done: true },
              { title: "Pricing page", done: true },
              { title: "Contact page", done: true },
              { title: "Blog index", done: true },
            ],
          },
          { title: "Visual direction", owner: "grace", status: "done" },
          { title: "Component inventory", owner: "grace", status: "done" },
          {
            title: "High-fidelity designs",
            owner: "grace",
            status: "done",
            description: "The source of truth for spacing, type and empty states.",
          },
          { title: "Accessibility review", owner: "erin", status: "done" },
          { title: "Design system handoff", owner: "grace", status: "done" },
          { title: "Prototype usability tests", owner: "carol", status: "done" },
        ],
      },
      {
        name: "Build",
        description: "Templates, components and the content pipeline.",
        start: -2,
        end: 22,
        tags: ["frontend", "backend", "api", "performance"],
        tasks: [
          { title: "Set up the CMS", owner: "bob", status: "in_progress", pinned: true },
          {
            title: "Implement page templates",
            owner: "dave",
            status: "in_progress",
            subtasks: [
              { title: "Home", done: true },
              { title: "Pricing", done: true },
              { title: "Blog" },
              { title: "Contact" },
            ],
          },
          {
            title: "Cookie banner copy sign-off",
            owner: "carol",
            status: "in_progress",
            start: -2,
            due: -1,
            tags: ["content"],
            description: "Overdue: legal has not signed off yet.",
          },
          { title: "Build the component library", owner: "grace", status: "in_progress" },
          { title: "Search and filtering", owner: "dave" },
          { title: "Forms and validation", owner: "dave" },
          { title: "Image pipeline and CDN", owner: "hank" },
          { title: "Performance budget", owner: "dave" },
          { title: "Analytics and consent", owner: "hank" },
        ],
      },
      {
        name: "Launch",
        description: "Migration, QA and go-live.",
        start: 24,
        end: 45,
        tags: ["content", "ops", "docs"],
        tasks: [
          {
            title: "Content migration dry run",
            owner: "erin",
            subtasks: [
              { title: "Draft import" },
              { title: "Fix redirects" },
            ],
          },
          { title: "SEO metadata and redirects", owner: "erin" },
          { title: "Cross-browser QA", owner: "dave" },
          { title: "Load and security checks", owner: "bob" },
          {
            title: "Launch checklist",
            owner: "ada",
            pinned: true,
            subtasks: [
              { title: "DNS and certificates" },
              { title: "Redirects checked" },
              { title: "Smoke tests" },
            ],
          },
          { title: "Go live and monitor", owner: "ada" },
          { title: "Post-launch retrospective", owner: "ada" },
        ],
      },
    ],
  },
  {
    key: "beacon",
    name: "Beacon mobile app",
    description: "First public release of the customer mobile app, including beta and store launch.",
    tags: ["Platform", "Product"],
    status: "active",
    start: -18,
    end: 60,
    owner: "carol",
    members: [
      { person: "dave", role: "editor" },
      { person: "erin", role: "editor" },
      { person: "grace", role: "viewer" },
      { person: "hank", role: "editor" },
    ],
    subscribers: [
      { person: "ada", role: "approver" },
      { person: "bob", role: "notify" },
    ],
    phases: [
      {
        name: "Prototype",
        description: "Prove the shape of the app before committing to the build.",
        start: -18,
        end: -9,
        tags: ["research", "mobile", "design"],
        tasks: [
          { title: "Clickable prototype", owner: "erin", status: "done" },
          {
            title: "Usability sessions",
            owner: "carol",
            status: "done",
            description: "Six sessions, two no-shows and one very useful argument about notifications.",
          },
          { title: "Summarise feedback", owner: "erin", status: "done" },
          { title: "Define MVP scope", owner: "carol", status: "done" },
          { title: "Platform decision", owner: "dave", status: "done" },
          { title: "Technical spike: offline storage", owner: "dave", status: "done" },
          { title: "Beta success metrics", owner: "carol", status: "done" },
        ],
      },
      {
        name: "Core features",
        description: "The release-blocking flows and the groundwork for beta.",
        start: -7,
        end: 20,
        tags: ["mobile", "backend", "api", "security"],
        tasks: [
          {
            title: "Sign in and onboarding",
            owner: "dave",
            status: "in_progress",
            pinned: true,
            subtasks: [
              { title: "Email sign-in", done: true },
              { title: "SSO", done: true },
              { title: "Profile setup" },
            ],
          },
          {
            title: "Fix the onboarding crash",
            owner: "dave",
            status: "in_progress",
            start: -7,
            due: -2,
            tags: ["bug"],
            description: "Overdue: the crash happens on older Android devices.",
          },
          { title: "Push notifications", owner: "erin", status: "in_progress" },
          {
            title: "Offline sync",
            owner: "dave",
            status: "in_progress",
            linkAs: "Offline sync — conflict matrix",
            linkOwner: "bob",
            linkTags: ["mobile", "backend"],
            subtasks: [
              { title: "Local cache", done: true },
              { title: "Conflict handling" },
              { title: "Queue retries" },
            ],
          },
          { title: "Settings screen", owner: "carol" },
          { title: "Deep links and sharing", owner: "hank", pinned: true },
          { title: "Biometric unlock", owner: "dave" },
          { title: "Crash reporting and telemetry", owner: "hank" },
          { title: "Accessibility pass", owner: "erin" },
        ],
      },
      {
        name: "Beta",
        description: "Get it into real hands and fix what breaks.",
        start: 22,
        end: 40,
        tags: ["mobile", "bug", "ops", "docs"],
        tasks: [
          { title: "Recruit beta testers", owner: "carol", pinned: true },
          { title: "Beta distribution pipeline", owner: "dave" },
          { title: "Triage beta feedback", owner: "erin" },
          {
            title: "Fix beta bugs",
            owner: "dave",
            subtasks: [
              { title: "iOS" },
              { title: "Android" },
            ],
          },
          { title: "Store listing copy", owner: "grace" },
          { title: "Screenshots and preview video", owner: "grace" },
          { title: "Privacy policy and data map", owner: "ada" },
          { title: "Beta readout", owner: "carol" },
        ],
      },
      {
        name: "Store launch",
        description: "Submit, roll out and watch the numbers.",
        start: 42,
        end: 60,
        tags: ["ops", "docs", "mobile"],
        tasks: [
          {
            title: "Release candidate",
            owner: "carol",
            pinned: true,
            subtasks: [
              { title: "Build and sign" },
              { title: "Smoke test" },
            ],
          },
          { title: "App Store review", owner: "carol" },
          { title: "Google Play review", owner: "dave" },
          { title: "Launch comms", owner: "grace" },
          { title: "Staged rollout", owner: "dave" },
          { title: "Monitor crash-free rate", owner: "hank" },
          { title: "Post-launch retro", owner: "carol" },
        ],
      },
    ],
  },
  {
    key: "helios",
    name: "Helios data platform",
    description: "Consolidate reporting into one warehouse, one semantic layer and a small set of dashboards.",
    tags: ["Growth"],
    status: "planning",
    start: 10,
    end: 85,
    owner: "bob",
    members: [
      { person: "erin", role: "editor" },
      { person: "frank", role: "viewer" },
      { person: "hank", role: "editor" },
    ],
    subscribers: [
      { person: "ada", role: "approver" },
      { person: "grace", role: "cc" },
    ],
    phases: [
      {
        name: "Requirements",
        description: "Agree the sources, the questions and the destination.",
        start: 10,
        end: 24,
        tags: ["data", "research", "docs"],
        tasks: [
          { title: "Collect reporting needs", owner: "bob", pinned: true },
          {
            title: "Source system inventory",
            owner: "erin",
            linkAs: "Source system inventory — SaaS tools",
            linkOwner: "frank",
            linkTags: ["data", "docs"],
            subtasks: [
              { title: "CRM" },
              { title: "Billing" },
              { title: "Product analytics" },
            ],
          },
          { title: "Data quality assessment", owner: "frank", pinned: true },
          { title: "Define the north-star metrics", owner: "bob" },
          { title: "Choose a warehouse", owner: "erin" },
          { title: "Architecture decision record", owner: "bob" },
          {
            title: "Old idea: build our own ETL",
            owner: "bob",
            description: "Rejected: the maintenance cost outweighed the licence.",
          },
        ],
      },
      {
        name: "Ingestion",
        description: "Connect the sources, monitor the pipes and make backfills boring.",
        start: 26,
        end: 55,
        tags: ["data", "backend", "api"],
        tasks: [
          { title: "Connect the CRM", owner: "erin" },
          { title: "Connect billing", owner: "bob" },
          { title: "Connect product analytics", owner: "hank" },
          { title: "Change-data-capture prototype", owner: "frank" },
          { title: "Ingestion monitoring", owner: "hank", pinned: true },
          { title: "Backfill plan", owner: "bob" },
          { title: "Data contracts", owner: "frank" },
        ],
      },
      {
        name: "Reporting",
        description: "Model the data and hand over dashboards people actually use.",
        start: 57,
        end: 85,
        tags: ["data", "frontend", "performance"],
        tasks: [
          { title: "Model the semantic layer", owner: "bob" },
          { title: "Executive dashboard", owner: "erin" },
          { title: "Finance dashboard", owner: "frank" },
          { title: "Row-level security", owner: "bob" },
          { title: "Query performance budget", owner: "erin" },
          { title: "Rollout and training", owner: "bob" },
          { title: "Handover documentation", owner: "frank" },
        ],
      },
    ],
  },
  {
    key: "orbit",
    name: "Orbit design system",
    description: "A shared component library and token set for every product.",
    tags: ["Design", "Product"],
    status: "active",
    start: -40,
    end: 20,
    owner: "grace",
    members: [
      { person: "ada", role: "editor" },
      { person: "carol", role: "viewer" },
      { person: "erin", role: "editor" },
      { person: "hank", role: "editor" },
    ],
    subscribers: [
      { person: "dave", role: "reviewer" },
      { person: "frank", role: "notify" },
    ],
    phases: [
      {
        name: "Audit",
        description: "Find out what exists, what is used and what it costs.",
        start: -40,
        end: -26,
        tags: ["design", "frontend", "research"],
        tasks: [
          { title: "Inventory existing components", owner: "grace", status: "done" },
          { title: "Audit colour and type usage", owner: "grace", status: "done" },
          { title: "Interview product teams", owner: "erin", status: "done" },
          { title: "Define adoption goals", owner: "carol", status: "done" },
          { title: "Component usage report", owner: "frank", status: "done" },
          { title: "Decide on a token format", owner: "grace", status: "done" },
          { title: "Write the RFC", owner: "grace", status: "done" },
        ],
      },
      {
        name: "Foundations",
        description: "Tokens, primitives and the documentation shell.",
        start: -24,
        end: -2,
        tags: ["design", "frontend", "accessibility", "docs"],
        tasks: [
          {
            title: "Colour tokens",
            owner: "grace",
            status: "in_progress",
            pinned: true,
            linkAs: "Colour tokens — dark theme",
            linkOwner: "grace",
            linkTags: ["design", "accessibility"],
            subtasks: [
              { title: "Light theme", done: true },
              { title: "Dark theme" },
              { title: "High contrast" },
            ],
          },
          { title: "Type scale", owner: "grace", status: "in_progress" },
          { title: "Spacing and layout primitives", owner: "carol" },
          { title: "Icon set", owner: "grace" },
          { title: "Accessibility baseline", owner: "erin" },
          { title: "Component API guidelines", owner: "carol" },
          {
            title: "Documentation site shell",
            owner: "frank",
            status: "in_progress",
            subtasks: [
              { title: "Navigation" },
              { title: "Live examples" },
            ],
          },
        ],
      },
      {
        name: "Adoption",
        description: "Move real screens onto the system and make contributing easy.",
        start: 2,
        end: 20,
        tags: ["frontend", "docs", "tech-debt"],
        tasks: [
          { title: "Migrate the settings page", owner: "dave" },
          { title: "Migrate the billing flow", owner: "carol" },
          { title: "Codemods for old buttons", owner: "frank" },
          { title: "Visual regression tests", owner: "hank" },
          { title: "Contribution guide", owner: "grace" },
          { title: "Office hours and training", owner: "grace" },
          { title: "Adoption dashboard", owner: "frank" },
        ],
      },
    ],
  },
  {
    key: "intranet",
    name: "Intranet clean-up",
    description: "Finished last quarter: stale pages removed, content migrated and the old site retired.",
    tags: ["Internal"],
    status: "completed",
    start: -100,
    end: -40,
    actualEnd: -40,
    owner: "erin",
    members: [
      { person: "ada", role: "viewer" },
      { person: "bob", role: "viewer" },
      { person: "frank", role: "viewer" },
      { person: "hank", role: "viewer" },
    ],
    subscribers: [
      { person: "frank", role: "cc" },
      { person: "grace", role: "notify" },
    ],
    phases: [
      {
        name: "Clean-up",
        description: "Remove what nobody reads and fix what everybody trips over.",
        start: -100,
        end: -78,
        tags: ["content", "docs", "ops"],
        tasks: [
          { title: "Remove stale pages", owner: "erin", status: "done" },
          { title: "Fix broken links", owner: "ada", status: "done" },
          { title: "Archive old news", owner: "erin", status: "done" },
          { title: "Merge duplicate spaces", owner: "bob", status: "done" },
          { title: "Update the navigation", owner: "erin", status: "done" },
          { title: "Redirect map", owner: "hank", status: "done" },
          { title: "Content owner sign-off", owner: "ada", status: "done" },
        ],
      },
      {
        name: "Migration",
        description: "Move the surviving content and teach the editors the new site.",
        start: -76,
        end: -46,
        tags: ["ops", "infra", "docs"],
        tasks: [
          { title: "Choose the new intranet", owner: "bob", status: "done" },
          { title: "Export the old content", owner: "erin", status: "done" },
          { title: "Import into the new site", owner: "frank", status: "done" },
          { title: "Fix formatting and images", owner: "erin", status: "done" },
          {
            title: "Search and permissions test",
            owner: "bob",
            status: "done",
            subtasks: [
              { title: "Search relevance", done: true },
              { title: "Permission matrix", done: true },
            ],
          },
          { title: "Train the editors", owner: "ada", status: "done" },
          { title: "Go-live dry run", owner: "erin", status: "done" },
        ],
      },
      {
        name: "Wrap-up",
        description: "Tidy the loose ends and write down what to do differently.",
        start: -44,
        end: -40,
        tags: ["docs", "ops"],
        tasks: [
          { title: "Post-migration cleanup", owner: "erin", status: "done" },
          { title: "Retrospective", owner: "ada", status: "done" },
        ],
      },
    ],
  },
  {
    key: "harbor",
    name: "Harbor office move",
    description: "Archived: lease signed, equipment moved and the old office handed back.",
    tags: ["Operations", "Internal"],
    status: "archived",
    start: -200,
    end: -150,
    actualEnd: -150,
    owner: "dave",
    members: [
      { person: "ada", role: "viewer" },
      { person: "bob", role: "viewer" },
      { person: "erin", role: "viewer" },
      { person: "grace", role: "viewer" },
    ],
    subscribers: [
      { person: "carol", role: "cc" },
      { person: "frank", role: "notify" },
    ],
    phases: [
      {
        name: "Assessment",
        description: "Agree what we need, what we can afford and where we land.",
        start: -200,
        end: -178,
        tags: ["ops", "research"],
        tasks: [
          { title: "Space requirements", owner: "dave", status: "done" },
          { title: "Shortlist buildings", owner: "grace", status: "done" },
          { title: "Budget approval", owner: "ada", status: "done" },
          { title: "Landlord negotiation", owner: "dave", status: "done" },
          { title: "Lease signed", owner: "ada", status: "done" },
        ],
      },
      {
        name: "Move",
        description: "The move weekend and everything that had to work on Monday.",
        start: -176,
        end: -152,
        tags: ["ops", "infra", "security"],
        tasks: [
          { title: "Removal plan", owner: "dave", status: "done" },
          { title: "IT and network cutover", owner: "bob", status: "done" },
          { title: "Security and access cards", owner: "erin", status: "done" },
          { title: "Furniture and fit-out", owner: "grace", status: "done" },
          { title: "Move weekend", owner: "dave", status: "done" },
          { title: "Old office handover", owner: "dave", status: "done" },
        ],
      },
    ],
  },
];

/** A task's dates inside its phase, generated deterministically unless the spec gives them. */
function datesFor(phase: PhaseSpec, index: number): { start: number; due: number } {
  const task = phase.tasks[index]!;
  const count = Math.max(1, phase.tasks.length);
  const span = Math.max(1, phase.end - phase.start);
  const start =
    task.start ??
    Math.min(
      phase.end,
      Math.max(phase.start, phase.start + Math.round((span * index) / count) + Math.floor(random() * 3) - 1),
    );
  const due = task.due ?? Math.min(phase.end, start + 2 + Math.floor(random() * 5));
  return { start, due: Math.max(start, due) };
}

/** Past work is mostly done, current work is moving, future work is still To do. */
function statusFor(projectStatus: ProjectSpec["status"], start: number, due: number): TaskStatus {
  if (projectStatus === "completed" || projectStatus === "archived") return "done";
  if (projectStatus === "planning") return "todo";
  if (due < 0) {
    return chance(0.8) ? "done" : chance(0.5) ? "review" : "in_progress";
  }
  if (start <= 0) {
    return pick(["todo", "in_progress", "in_progress", "review"] as const);
  }
  return "todo";
}

/** Sub-tasks of a done task are done; open tasks get a deterministic mix. */
function subtaskDone(parentStatus: TaskStatus, explicit: boolean | undefined): boolean {
  if (explicit !== undefined) return explicit;
  if (parentStatus === "done") return true;
  if (parentStatus === "todo") return false;
  return parentStatus === "review" ? chance(0.6) : chance(0.3);
}

interface BuiltProject {
  id: number;
  phaseIds: number[];
  taskIds: Map<string, number>;
}

async function transition(spec: ProjectSpec, projectId: number): Promise<void> {
  if (spec.status === "planning") return;
  await updateProject(sql, admin, projectId, { status: "active" });
  if (spec.status === "active") return;
  await updateProject(sql, admin, projectId, {
    status: "completed",
    actualEndDate: day(spec.actualEnd ?? spec.end),
  });
  if (spec.status === "archived") await updateProject(sql, admin, projectId, { status: "archived" });
}

async function build(spec: ProjectSpec): Promise<BuiltProject> {
  const owner = person(spec.owner);
  const created = await createProject(sql, admin, {
    name: spec.name,
    description: spec.description,
    status: "planning",
    startDate: day(spec.start),
    predictedEndDate: day(spec.end),
    ownerId: owner.id,
  });
  await setProjectTags(sql, admin, created.id, { tagIds: spec.tags.map((name) => projectTagIds.get(name)!) });
  for (const m of spec.members) await addMember(sql, admin, created.id, person(m.person).id, m.role);
  for (const s of spec.subscribers) {
    await setProjectSubscriber(sql, admin, created.id, { userId: person(s.person).id, role: s.role });
  }

  const phaseIds: number[] = [];
  const taskIds = new Map<string, number>();
  for (const phase of spec.phases) {
    const startDate = day(phase.start);
    const endDate = day(phase.end);
    // Projects start without phases (as in the app), so each one is created explicitly. A new
    // phase is unscheduled, so it is then given its dates, as the Schedule dialog would.
    const phaseId = (
      await createPhase(sql, admin, created.id, {
        name: phase.name,
        description: phase.description ?? "",
      })
    ).id;
    await schedulePhases(sql, admin, created.id, { phases: [{ id: phaseId, startDate, endDate }] });
    phaseIds.push(phaseId);

    for (const [index, task] of phase.tasks.entries()) {
      const { start, due } = datesFor(phase, index);
      const status = task.status ?? statusFor(spec.status, start, due);
      const ownerId = person(task.owner).id;
      const result = await createTask(sql, admin, created.id, {
        phaseId,
        title: task.title,
        description: task.description ?? "",
        ownerId,
        status,
        reminderAt: status === "done" ? null : `${day(due)}T09:00`,
      });
      const id = result.task.id;
      taskIds.set(task.title, id);
      if (task.pinned) await updateTask(sql, admin, id, { isPinned: true });

      for (const sub of task.subtasks ?? []) {
        await createTask(sql, admin, created.id, {
          phaseId,
          parentId: id,
          title: sub.title,
          ownerId,
          status: subtaskDone(status, sub.done) ? "done" : "todo",
        });
      }
      await tagTask(admin, id, phase.tags, task.tags ?? []);

      if (task.linkAs) {
        // A second, separate task on the same board that shares this task's sub-task list.
        const second = await createTask(sql, admin, created.id, {
          phaseId,
          title: task.linkAs,
          ownerId: person(task.linkOwner ?? task.owner).id,
          reminderAt: status === "done" ? null : `${day(due)}T09:00`,
        });
        const secondId = second.task.id;
        await tagTask(admin, secondId, phase.tags, task.linkTags ?? []);
        await linkSubtasks(sql, admin, id, { targetId: secondId });
        // The second task has its own status per sub-task: close them if this task is finished
        // (the service refuses to complete a parent before them).
        if (status === "done") {
          const copies = await sql<{ id: number }[]>`
            SELECT id FROM tasks WHERE parent_id = ${secondId} AND status <> 'done' ORDER BY order_index, id`;
          for (const sub of copies) await updateTask(sql, admin, sub.id, { status: "done" });
          await updateTask(sql, admin, secondId, { status: "done" });
        }
      }
    }
  }

  // Chain phases finish -> start, after the tasks so nothing has to move.
  for (let i = 1; i < phaseIds.length; i++) {
    await addPhaseDependency(sql, admin, phaseIds[i]!, { predecessorId: phaseIds[i - 1]! });
  }
  await transition(spec, created.id);
  return { id: created.id, phaseIds, taskIds };
}

const built = new Map<string, BuiltProject>();
for (const spec of projects) built.set(spec.key, await build(spec));
const projectId = (key: string) => built.get(key)!.id;
const taskId = (project: string, title: string) => {
  const id = built.get(project)!.taskIds.get(title);
  if (id === undefined) throw new Error(`No task "${title}" in ${project}`);
  return id;
};

// ---- Subscriber overrides on individual tasks ----
// Project subscribers hear about a project; a task can add one at a different role or exclude one.

const subscribe = (project: string, title: string, key: PersonKey, role: SubscriberRole) =>
  setTaskSubscriber(sql, admin, taskId(project, title), { userId: person(key).id, isExcluded: false, role });

await subscribe("apollo", "High-fidelity designs", "carol", "approver");
await subscribe("apollo", "Launch checklist", "erin", "approver");
await subscribe("apollo", "Launch checklist", "frank", "cc");
await setTaskSubscriber(sql, admin, taskId("apollo", "SEO metadata and redirects"), {
  userId: person("frank").id,
  isExcluded: true,
});
await subscribe("beacon", "Beta distribution pipeline", "ada", "approver");
await subscribe("beacon", "Beta readout", "bob", "reviewer");
await subscribe("helios", "Architecture decision record", "ada", "approver");
await subscribe("orbit", "Accessibility baseline", "dave", "reviewer");

// ---- Project-level links ----
// Chained one per project, and all already satisfied, so the seed's dates stay where they are.

await addDependency(sql, admin, projectId("apollo"), { predecessorId: projectId("orbit"), type: "SS", lagDays: 0 });
await addDependency(sql, admin, projectId("beacon"), { predecessorId: projectId("apollo"), type: "FF", lagDays: 0 });
await addDependency(sql, admin, projectId("helios"), { predecessorId: projectId("intranet"), type: "FS", lagDays: 5 });

// ---- Personal boards ----

interface PersonalTask {
  title: string;
  status: TaskStatus;
  pinned?: boolean;
  tags: TagKey[];
}
const personalTasks: Record<PersonKey, PersonalTask[]> = {
  ada: [
    { title: "Draft the quarterly update", status: "done", tags: ["docs"] },
    { title: "Review the design-system RFC", status: "in_progress", tags: ["design", "docs"] },
    { title: "Book the offsite venue", status: "todo", pinned: true, tags: ["ops"] },
    { title: "Read the incident review", status: "todo", tags: ["security"] },
  ],
  bob: [
    { title: "Fix the flaky payment test", status: "done", tags: ["bug", "backend"] },
    { title: "Prototype webhook retries", status: "in_progress", tags: ["backend", "api"] },
    { title: "Write the on-call handover", status: "todo", pinned: true, tags: ["docs", "ops"] },
    { title: "Retire old feature flags", status: "todo", tags: ["tech-debt"] },
  ],
  carol: [
    { title: "Prepare the beta readout", status: "done", tags: ["docs"] },
    { title: "Ask legal about the privacy copy", status: "in_progress", tags: ["content", "security"] },
    { title: "Plan the launch party", status: "todo", pinned: true, tags: ["ops"] },
    { title: "Update the hiring scorecard", status: "todo", tags: ["docs"] },
  ],
  dave: [
    { title: "Try the new offline build", status: "done", tags: ["mobile"] },
    { title: "Tidy the Android release notes", status: "in_progress", tags: ["mobile", "docs"] },
    { title: "Pair on the sync bug", status: "todo", pinned: true, tags: ["bug", "mobile"] },
    { title: "Read the accessibility guide", status: "todo", tags: ["accessibility"] },
  ],
  erin: [
    { title: "Summarise the usability sessions", status: "done", tags: ["research"] },
    { title: "Draft the beta survey", status: "in_progress", tags: ["research", "docs"] },
    { title: "Check the push notification copy", status: "todo", pinned: true, tags: ["mobile", "content"] },
    { title: "Book a research room", status: "todo", tags: ["ops"] },
  ],
  frank: [
    { title: "Review the data contracts", status: "done", tags: ["data", "docs"] },
    { title: "Draft the ingestion runbook", status: "in_progress", tags: ["data", "docs"] },
    { title: "Test the backfill script", status: "todo", pinned: true, tags: ["data", "bug"] },
    { title: "Read the warehouse cost report", status: "todo", tags: ["data"] },
  ],
  grace: [
    { title: "Export the new brand assets", status: "done", tags: ["design"] },
    { title: "Review the dark theme tokens", status: "in_progress", tags: ["design", "accessibility"] },
    { title: "Write the contribution guide intro", status: "todo", pinned: true, tags: ["docs"] },
    { title: "Audit the icon set", status: "todo", tags: ["design"] },
  ],
  hank: [
    { title: "Map the telemetry events", status: "done", tags: ["data", "mobile"] },
    { title: "Check the crash dashboard", status: "in_progress", tags: ["mobile", "bug"] },
    { title: "Write the deep-link test plan", status: "todo", pinned: true, tags: ["mobile", "docs"] },
    { title: "Review the release checklist", status: "todo", tags: ["ops"] },
  ],
};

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

const backlogTasks: { title: string; owner?: PersonKey; tags: TagKey[] }[] = [
  { title: "Replace the office printer", tags: ["ops"] },
  { title: "Write the Q3 retro notes", owner: "ada", tags: ["docs"] },
  { title: "Check the analytics dashboard", owner: "carol", tags: ["data"] },
  { title: "Small fixes that never made a phase", tags: ["tech-debt"] },
  { title: "Renew the TLS certificates", owner: "bob", tags: ["infra", "security"] },
  { title: "Audit unused seats", owner: "ada", tags: ["ops"] },
  { title: "Refresh the onboarding checklist", owner: "grace", tags: ["docs"] },
  { title: "Investigate the slow export", owner: "bob", tags: ["bug", "performance"] },
  { title: "Update the brand assets folder", owner: "grace", tags: ["design"] },
  { title: "Plan the winter offsite", owner: "carol", tags: ["ops"] },
  { title: "Triage the support backlog", owner: "erin", tags: ["ops"] },
  { title: "Document the release process", owner: "frank", tags: ["docs", "ops"] },
  { title: "Clean up the shared drive", tags: ["ops"] },
  { title: "Review the vendor contracts", owner: "ada", tags: ["docs"] },
  { title: "Retire the legacy status page", owner: "bob", tags: ["infra", "tech-debt"] },
  { title: "Collect team feedback on planning", owner: "erin", tags: ["research"] },
];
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
