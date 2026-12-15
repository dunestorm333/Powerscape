import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhaseListDTO, ProjectDTO, ProjectListDTO, TaskDTO } from "@powerscape/shared";
import { loadConfig } from "../src/config.js";
import { BASELINE_MIGRATION, migrate, openDatabase, REMINDER_JOB_LOCK, SQUASHED_MIGRATIONS, type Sql } from "../src/db/postgres.js";
import { getTaskRow } from "../src/services/phaseService.js";
import { runReminderCheck } from "../src/services/reminderJob.js";
import type { TaskResultDTO } from "../src/services/taskService.js";
import { openPool, realPostgres } from "./db.js";
import { as, column, createProject, setup, value, type TestContext } from "./helpers.js";

/** Postgres as the only database. */

let ctx: TestContext;
let pid: number;
let general: number;

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  general = (await phases()).phases[0]!.id;
});
afterEach(async () => {
  await ctx.app.close();
});

const req = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
  as(ctx, ctx.admin, { method, url, ...(payload === undefined ? {} : { payload }) });
const phases = async (projectId = pid) => (await req("GET", `/api/projects/${projectId}/phases`)).json() as PhaseListDTO;

async function mkTask(extra: Record<string, unknown> = {}): Promise<TaskDTO> {
  const res = await req("POST", `/api/projects/${pid}/tasks`, { phaseId: general, title: "T", ...extra });
  if (res.statusCode !== 201) throw new Error(res.body);
  return (res.json() as TaskResultDTO).task;
}

/** Resolves with what a Postgres error says; fails the test if the query succeeds. */
async function rejection(query: PromiseLike<unknown>): Promise<{ code: string; constraint_name?: string }> {
  try {
    await query;
  } catch (err) {
    return err as { code: string; constraint_name?: string };
  }
  throw new Error("Expected the query to fail");
}

describe("startup", () => {
  /** Runs the real server entrypoint in production mode and waits for it to exit (undefined unsets a variable). */
  const runServer = (env: Record<string, string | undefined>) =>
    new Promise<{ code: number | null; stderr: string }>((resolve) => {
      const server = fileURLToPath(new URL("../src/server.ts", import.meta.url));
      const child = spawn(process.execPath, ["--import", "tsx", "--conditions=source", server], {
        env: { PATH: process.env.PATH ?? "", NODE_ENV: "production", SESSION_SECRET: "x".repeat(32), PORT: "0", ...env },
      });
      let stderr = "";
      child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
      child.on("exit", (code) => resolve({ code, stderr }));
    });

  it("requires DATABASE_URL in production, with a clear message", () => {
    const production = { NODE_ENV: "production", SESSION_SECRET: "x".repeat(32) };
    expect(() => loadConfig(production)).toThrow(/DATABASE_URL must be set/);
    expect(loadConfig({ ...production, DATABASE_URL: "postgres://db/powerscape" }).databaseUrl).toBe("postgres://db/powerscape");
    expect(() => loadConfig({ ...production, DATABASE_URL: "postgres://db/x", DATABASE_POOL_SIZE: "0" })).toThrow(/DATABASE_POOL_SIZE/);
    expect(loadConfig({ ...production, DATABASE_URL: "postgres://db/x" }).databasePoolSize).toBe(10);
  });

  it("requires a SESSION_SECRET of at least 32 characters in production, with a clear message", () => {
    const production = { NODE_ENV: "production", DATABASE_URL: "postgres://db/x" };
    const message = /SESSION_SECRET must be set to at least 32 characters in production/;
    expect(() => loadConfig(production)).toThrow(message);
    expect(() => loadConfig({ ...production, SESSION_SECRET: "" })).toThrow(message);
    expect(() => loadConfig({ ...production, SESSION_SECRET: "x".repeat(31) })).toThrow(message);
    expect(loadConfig({ ...production, SESSION_SECRET: "x".repeat(32) }).sessionSecret).toBe("x".repeat(32));
    // Outside production a missing secret falls back to a development one.
    expect(loadConfig({ NODE_ENV: "test" }).sessionSecret).not.toBe("");
  });

  it("the server exits with a message when SESSION_SECRET is missing or too short, before touching the database", async () => {
    // An unreachable database, so getting as far as connecting would print a different message.
    const env = { DATABASE_URL: "postgres://app:secret@127.0.0.1:1/powerscape" };
    const [missing, short] = await Promise.all([
      runServer({ ...env, SESSION_SECRET: undefined }),
      runServer({ ...env, SESSION_SECRET: "too-short" }),
    ]);
    for (const result of [missing, short]) {
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("Powerscape can't start: SESSION_SECRET must be set to at least 32 characters in production");
      expect(result.stderr).not.toContain("Can't reach the database");
    }
  }, 30_000);

  it("reads APP_ENV, defaults it from NODE_ENV and refuses unknown values", () => {
    const production = { NODE_ENV: "production", SESSION_SECRET: "x".repeat(32), DATABASE_URL: "postgres://db/x" };
    expect(loadConfig(production).appEnv).toBe("production");
    expect(loadConfig({ NODE_ENV: "test" }).appEnv).toBe("development");
    expect(loadConfig({ ...production, APP_ENV: "staging" }).appEnv).toBe("staging");
    // Trimmed and lower-cased, so a compose file can pass it in any shape.
    expect(loadConfig({ ...production, APP_ENV: " Staging " }).appEnv).toBe("staging");
    expect(loadConfig({ ...production, APP_ENV: "" }).appEnv).toBe("production");
    expect(() => loadConfig({ ...production, APP_ENV: "prod" })).toThrow(/APP_ENV must be one of/);
  });

  it("refuses to open a database it can't reach, without printing the password", async () => {
    const err = await openDatabase("postgres://app:secret@127.0.0.1:1/powerscape").then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(err?.message).toMatch(/^Can't reach the database at postgres:\/\/app:\*\*\*@127\.0\.0\.1:1\/powerscape/);
    expect(err?.message).not.toContain("secret");
  });

  it("the server exits with a message when DATABASE_URL is missing or unreachable", async () => {
    const missing = await runServer({});
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("Powerscape can't start: DATABASE_URL must be set");
    const unreachable = await runServer({ DATABASE_URL: "postgres://app:secret@127.0.0.1:1/powerscape" });
    expect(unreachable.code).toBe(1);
    expect(unreachable.stderr).toContain("Powerscape can't start: Can't reach the database");
    expect(unreachable.stderr).not.toContain("secret");
  }, 30_000);
});

describe("the 1.0 schema", () => {
  it("is the baseline plus the migrations after it, each recorded once", async () => {
    expect(await column(ctx.db`SELECT name FROM schema_migrations ORDER BY name`)).toEqual([
      "000_baseline.sql",
      "033_team_board_name.sql",
      "034_drop_unused_columns.sql",
      "035_branding.sql",
      "036_user_background.sql",
      "037_background_enabled.sql",
      "038_actual_start_date.sql",
      "039_link_groups.sql",
    ]);
  });

  it("builds a new database with one workspace, Default, in the instance's time zone", async () => {
    // Run the baseline in a scratch schema inside a transaction that is rolled back.
    const baseline = readFileSync(new URL(`../src/db/migrations/${BASELINE_MIGRATION}`, import.meta.url), "utf8");
    const rolledBack = new Error("roll back");
    let seeded: unknown[] = [];
    await ctx.db
      .begin(async (tx) => {
        await tx`CREATE SCHEMA baseline_check`;
        await tx`SET LOCAL search_path = baseline_check, public`;
        await tx`SELECT set_config('app.workspace_timezone', 'Europe/Berlin', true)`;
        await tx.unsafe(baseline);
        seeded = [
          ...(await tx`SELECT name, time_zone, working_weekends FROM baseline_check.workspaces`),
          await value(tx`SELECT count(*) FROM baseline_check.workspace_settings`),
        ];
        throw rolledBack;
      })
      .catch((err: unknown) => {
        if (err !== rolledBack) throw err;
      });
    expect(seeded).toEqual([{ name: "Default", time_zone: "Europe/Berlin", working_weekends: false }, 1]);
  });

  /** Records the migrations as a database built by an earlier release would have them. */
  async function recordAs(names: readonly string[]) {
    await ctx.db`DELETE FROM schema_migrations`;
    for (const name of names) await ctx.db`INSERT INTO schema_migrations (name) VALUES (${name})`;
  }
  const recorded = () => column(ctx.db`SELECT name FROM schema_migrations ORDER BY name`);

  it("upgrades a 0.15.0.0 database without running the baseline, keeping its data", async () => {
    await mkTask({ title: "Kept" });
    await recordAs([...SQUASHED_MIGRATIONS, "033_team_board_name.sql", "034_drop_unused_columns.sql"]);

    await migrate(ctx.db);

    // The old rows stay, so the database can still go back to 0.15.0.0.
    expect(await recorded()).toEqual([BASELINE_MIGRATION, ...SQUASHED_MIGRATIONS, "033_team_board_name.sql", "034_drop_unused_columns.sql", "035_branding.sql", "036_user_background.sql", "037_background_enabled.sql", "038_actual_start_date.sql", "039_link_groups.sql"]);
    expect(await column(ctx.db`SELECT title FROM tasks WHERE title = 'Kept'`)).toEqual(["Kept"]);
    expect((await req("GET", `/api/projects/${pid}/phases`)).statusCode).toBe(200);
    // Later starts change nothing.
    await migrate(ctx.db);
    expect(await recorded()).toHaveLength(SQUASHED_MIGRATIONS.length + 8);
  });

  it("upgrades a 0.14.5.0 database, running only the migrations that came after it", async () => {
    await recordAs(SQUASHED_MIGRATIONS);

    await migrate(ctx.db);

    expect(await recorded()).toEqual([BASELINE_MIGRATION, ...SQUASHED_MIGRATIONS, "033_team_board_name.sql", "034_drop_unused_columns.sql", "035_branding.sql", "036_user_background.sql", "037_background_enabled.sql", "038_actual_start_date.sql", "039_link_groups.sql"]);
    expect((await req("GET", `/api/projects/${pid}/phases`)).statusCode).toBe(200);
  });

  it("refuses a database older than 0.14.5.0, changing nothing and saying which version to run first", async () => {
    await recordAs(SQUASHED_MIGRATIONS.slice(0, 20));

    await expect(migrate(ctx.db)).rejects.toThrow(
      /older than 0\.14\.5\.0.*hasn't run 021_no_subtask_tags\.sql.*Run Powerscape 0\.15\.0\.0 on it once/,
    );
    expect(await recorded()).toEqual(SQUASHED_MIGRATIONS.slice(0, 20));
    // Put the record back, so the later tests' pools on this database can migrate.
    await recordAs([BASELINE_MIGRATION, "033_team_board_name.sql", "034_drop_unused_columns.sql", "035_branding.sql", "036_user_background.sql", "037_background_enabled.sql", "038_actual_start_date.sql", "039_link_groups.sql"]);
  });

  it("uses native types", async () => {
    const type = (table: string, col: string) =>
      value<string>(ctx.db`SELECT data_type FROM information_schema.columns WHERE table_name = ${table} AND column_name = ${col}`);
    expect(await type("tasks", "is_pinned")).toBe("boolean");
    expect(await type("projects", "start_date")).toBe("date");
    expect(await type("tasks", "created_at")).toBe("timestamp with time zone");
    expect(await type("tasks", "reminder_at")).toBe("timestamp without time zone");
    expect(await type("users", "email")).toBe("USER-DEFINED"); // citext
    expect(await type("audit_log", "old_values")).toBe("jsonb");
    expect(await value(ctx.db`SELECT is_identity FROM information_schema.columns WHERE table_name = 'tasks' AND column_name = 'id'`)).toBe("YES");
  });

  it("treats emails and tag names case-insensitively", async () => {
    expect((await rejection(ctx.db`INSERT INTO users (email, display_name) VALUES ('ADMIN@example.com', 'Copy')`)).code).toBe("23505");
    await ctx.db`INSERT INTO tags (name, color, workspace_id) VALUES ('Urgent', '#112233', (SELECT id FROM workspaces ORDER BY id LIMIT 1))`;
    expect((await rejection(ctx.db`INSERT INTO tags (name, color, workspace_id) VALUES ('URGENT', '#112233', (SELECT id FROM workspaces ORDER BY id LIMIT 1))`)).code).toBe("23505");
    // The API reports the clash the same way.
    expect((await req("POST", "/api/tags", { name: "urgent", color: "#445566" })).statusCode).toBe(409);
  });

  it("checks dates, colours, roles and subscriber overrides", async () => {
    const check = async (query: PromiseLike<unknown>) => expect((await rejection(query)).code).toBe("23514");
    await check(ctx.db`UPDATE projects SET predicted_end_date = '2030-01-01' WHERE id = ${pid}`);
    await check(ctx.db`UPDATE project_phases SET end_date = '2030-01-01' WHERE id = ${general}`);
    await check(ctx.db`INSERT INTO tags (name, color, workspace_id) VALUES ('Red', 'red', (SELECT id FROM workspaces ORDER BY id LIMIT 1))`);
    await check(ctx.db`UPDATE users SET system_role = 'owner'`);
    const t = await mkTask();
    await check(ctx.db`INSERT INTO task_subscribers (task_id, user_id, subscriber_role, is_excluded) VALUES (${t.id}, 1, 'cc', true)`);
    await check(ctx.db`INSERT INTO task_subscribers (task_id, user_id, subscriber_role, is_excluded) VALUES (${t.id}, 1, NULL, false)`);
    // One backlog per workspace, and one personal board per user.
    await req("GET", "/api/backlog");
    expect((await rejection(ctx.db`INSERT INTO projects (owner_id, name, start_date, predicted_end_date, is_backlog, workspace_id) VALUES (1, 'B2', '2030-01-01', '2030-01-02', true, (SELECT id FROM workspaces ORDER BY id LIMIT 1))`)).code).toBe("23505");
    await req("GET", "/api/personal-project");
    expect((await rejection(ctx.db`INSERT INTO projects (owner_id, name, start_date, predicted_end_date, personal_owner_id) VALUES (1, 'P2', '2030-01-01', '2030-01-02', 1)`)).code).toBe("23505");
  });

  it("cascades a project's contents and keeps a phase with tasks", async () => {
    const parent = await mkTask({ title: "Parent" });
    await mkTask({ title: "Child", parentId: parent.id });
    await ctx.db`INSERT INTO tags (name, color, workspace_id) VALUES ('x', '#112233', (SELECT id FROM workspaces ORDER BY id LIMIT 1))`;
    await ctx.db`INSERT INTO task_tags (task_id, tag_id) SELECT ${parent.id}, id FROM tags`;
    // A phase can't go while tasks are in it.
    expect((await rejection(ctx.db`DELETE FROM project_phases WHERE id = ${general}`)).code).toBe("23001");
    // A parent takes its sub-tasks and tag links with it.
    await ctx.db`DELETE FROM tasks WHERE id = ${parent.id}`;
    expect(await value(ctx.db`SELECT COUNT(*) FROM tasks`)).toBe(0);
    expect(await value(ctx.db`SELECT COUNT(*) FROM task_tags`)).toBe(0);
    // A project takes its phases, tasks, members, links and subscribers with it.
    const other = await createProject(ctx, ctx.admin, "Beta", "2030-04-01", "2030-04-30");
    await req("POST", `/api/projects/${other}/dependencies`, { predecessorId: pid });
    await mkTask();
    await ctx.db`DELETE FROM projects WHERE id = ${pid}`;
    for (const table of ["project_phases", "tasks", "project_members", "dependencies"]) {
      expect(await value(ctx.db`SELECT COUNT(*) FROM ${ctx.db(table)} WHERE ${ctx.db(table === "dependencies" ? "source_project_id" : "project_id")} = ${pid}`)).toBe(0);
    }
    // A user who owns projects can't be deleted.
    expect((await rejection(ctx.db`DELETE FROM users WHERE id = 1`)).code).toBe("23001");
  });
});

describe("values round-trip unchanged", () => {
  it("keeps dates, reminders and timestamps as the same ISO strings", async () => {
    const project = (await req("GET", `/api/projects/${pid}`)).json() as { project: ProjectDTO };
    expect(project.project).toMatchObject({ startDate: "2030-01-07", predictedEndDate: "2030-03-29", isPinned: false });
    expect(project.project.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    const t = await mkTask({ reminderAt: "2030-01-10T23:45" });
    expect(t.reminderAt).toBe("2030-01-10T23:45");
    expect(t.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    // A moment close to midnight, written and read back exactly, whatever the session's zone.
    await ctx.db`UPDATE tasks SET completed_at = '2030-01-10T23:59:59.999Z', status = 'done' WHERE id = ${t.id}`;
    expect(((await req("GET", `/api/tasks/${t.id}`)).json() as TaskDTO).completedAt).toBe("2030-01-10T23:59:59.999Z");
    const elsewhere = await ctx.db.begin(async (tx) => {
      await tx`SET LOCAL TIME ZONE 'Pacific/Kiritimati'`;
      return (await getTaskRow(tx, t.id)).completed_at;
    });
    expect(elsewhere).toBe("2030-01-10T23:59:59.999Z");
    const list = (await phases()).phases[0]!;
    expect([list.startDate, list.endDate]).toEqual(["2030-01-07", "2030-03-29"]);
  });

  it("returns counts as numbers", async () => {
    await mkTask({ status: "done" });
    await mkTask();
    const listed = ((await req("GET", "/api/projects")).json() as ProjectListDTO).projects.find((p) => p.id === pid)!;
    expect(listed.progress).toEqual({ done: 1, total: 2, percent: 50 });
  });
});

describe("concurrent writes", () => {
  it("two clients reordering the same tasks at once leave one consistent order", async () => {
    const tasks: TaskDTO[] = [];
    for (let i = 0; i < 6; i++) tasks.push(await mkTask({ title: `T${i}` }));
    // Everyone drags at once: each move reads the list and rewrites it.
    const moves = tasks.map((t, i) => req("PATCH", `/api/tasks/${t.id}`, { orderIndex: (i * 7) % tasks.length }));
    const results = await Promise.all(moves);
    expect(results.map((r) => r.statusCode)).toEqual(tasks.map(() => 200));
    const order = (await ctx.db<{ order_index: number }[]>`SELECT order_index FROM tasks WHERE phase_id = ${general} ORDER BY order_index`).map(
      (r) => r.order_index,
    );
    expect(order).toEqual([0, 1, 2, 3, 4, 5]);
    // Each move is still one undoable batch.
    const batches = results.map((r) => (r.json() as TaskResultDTO).batchId);
    expect(new Set(batches).size).toBe(batches.length);
  });

  it("two clients moving linked projects at once keep the chain valid", async () => {
    const b = await createProject(ctx, ctx.admin, "Beta", "2030-04-01", "2030-04-30");
    const c = await createProject(ctx, ctx.admin, "Gamma", "2030-05-01", "2030-05-31");
    await req("POST", `/api/projects/${b}/dependencies`, { predecessorId: pid });
    await req("POST", `/api/projects/${c}/dependencies`, { predecessorId: b });
    const [first, second] = await Promise.all([
      req("POST", `/api/projects/${pid}/move`, { startDate: "2030-02-04", predictedEndDate: "2030-04-26" }),
      req("POST", `/api/projects/${b}/move`, { startDate: "2030-04-08", predictedEndDate: "2030-05-17" }),
    ]);
    expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
    const dates = new Map(((await req("GET", "/api/projects")).json() as ProjectListDTO).projects.map((p) => [p.id, p]));
    // No lost update: every project sits where the last move that touched it put it ...
    for (const id of [pid, b, c]) {
      const [last] = await ctx.db<{ new_values: { startDate: string; predictedEndDate: string } }[]>`
        SELECT new_values FROM audit_log WHERE entity_type = 'project' AND entity_id = ${id} AND action = 'project_moved'
        ORDER BY id DESC LIMIT 1`;
      expect([dates.get(id)!.startDate, dates.get(id)!.predictedEndDate]).toEqual([last!.new_values.startDate, last!.new_values.predictedEndDate]);
    }
    // ... and the end of the chain was pushed past the last position of the project before it.
    expect(dates.get(c)!.startDate > dates.get(b)!.predictedEndDate).toBe(true);
  });

  it("two first visits to the backlog create it once", async () => {
    const [x, y] = await Promise.all([req("GET", "/api/backlog"), req("GET", "/api/backlog")]);
    expect((x.json() as { projectId: number }).projectId).toBe((y.json() as { projectId: number }).projectId);
    expect(await value(ctx.db`SELECT COUNT(*) FROM projects WHERE is_backlog`)).toBe(1);
  });
});

describe("several replicas", () => {
  let other: Sql;
  beforeEach(async () => {
    other = await openPool();
  });
  afterEach(async () => {
    await other.end();
  });

  it("two instances running the reminder check at once notify once", async () => {
    const t = await mkTask({ reminderAt: "2030-01-10T09:00" });
    const now = new Date("2030-01-10T09:00:00.000Z");
    const results = await Promise.all([runReminderCheck(ctx.db, now), runReminderCheck(other, now)]);
    expect(results.flatMap((r) => r.notified)).toEqual([t.id]);
    expect(await value(ctx.db`SELECT COUNT(*) FROM notifications WHERE type = 'task_reminder'`)).toBe(1);
  });

  // PGlite is a single session, so another instance's lock can only be seen on a real server.
  it.runIf(realPostgres)("an instance skips the reminder check while another holds the lock", async () => {
    const t = await mkTask({ reminderAt: "2030-01-10T09:00" });
    const now = new Date("2030-01-10T09:00:00.000Z");
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const holder = other.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${REMINDER_JOB_LOCK})`;
      locked();
      await held;
    });
    await isLocked;
    expect(await runReminderCheck(ctx.db, now)).toEqual({ ran: false, notified: [], dueSoon: [], overdue: [], phaseOverdue: [], failed: [], failedPhases: [] });
    release();
    await holder;
    expect((await runReminderCheck(ctx.db, now)).notified).toEqual([t.id]);
  });
});
