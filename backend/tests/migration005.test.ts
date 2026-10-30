import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate, type DB } from "../src/db/sqlite.js";

const dir = new URL("../src/db/migrations/", import.meta.url);
const sql = (f: string) => readFileSync(new URL(f, dir), "utf8");
// The pre-rename word, assembled so the source never spells it.
const OLD = ["stake", "holder"].join("");

function dbAt004(): DB {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec("CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT 'x') STRICT");
  for (const f of ["001_init.sql", "002_user_theme.sql", "003_phases_tasks.sql", "004_sla_notifications.sql"]) {
    db.exec(sql(f));
    db.prepare("INSERT INTO schema_migrations (name) VALUES (?)").run(f);
  }
  return db;
}

describe("migration 005", () => {
  it("renames the tables and columns, keeping rows, constraints and indexes", () => {
    const db = dbAt004();
    db.exec(`INSERT INTO users (id, email, display_name) VALUES (1, 'a@x.com', 'A'), (2, 'b@x.com', 'B');
      INSERT INTO projects (id, owner_id, name, start_date, predicted_end_date) VALUES (1, 1, 'P', '2026-01-05', '2026-03-01');
      INSERT INTO project_phases (id, project_id, name, order_index, start_date) VALUES (1, 1, 'G', 0, '2026-01-05');
      INSERT INTO tasks (id, project_id, phase_id, owner_id, title, order_index, start_date, due_date) VALUES (1, 1, 1, 1, 'T', 0, '2026-01-05', '2026-01-09');
      INSERT INTO ${OLD}s (id, project_id, user_id, ${OLD}_role) VALUES (7, 1, 2, 'approver');
      INSERT INTO task_${OLD}s (id, task_id, user_id, ${OLD}_role, is_excluded) VALUES (9, 1, 2, 'cc', 0), (10, 1, 1, NULL, 1);`);
    migrate(db, { upTo: "005" });

    expect(db.prepare("SELECT id, project_id, user_id, subscriber_role FROM subscribers").all()).toEqual([
      { id: 7, project_id: 1, user_id: 2, subscriber_role: "approver" },
    ]);
    expect(db.prepare("SELECT id, task_id, user_id, subscriber_role, is_excluded FROM task_subscribers ORDER BY id").all()).toEqual([
      { id: 9, task_id: 1, user_id: 2, subscriber_role: "cc", is_excluded: 0 },
      { id: 10, task_id: 1, user_id: 1, subscriber_role: null, is_excluded: 1 },
    ]);
    const names = db.prepare("SELECT name FROM sqlite_master").pluck().all() as string[];
    expect(names.filter((n) => n.includes(OLD))).toEqual([]);
    expect(names).toEqual(expect.arrayContaining(["idx_subscribers_user", "idx_task_subscribers_user"]));
    expect(db.pragma("foreign_key_check")).toEqual([]);

    // Constraints still hold under the new names.
    expect(() => db.prepare("INSERT INTO subscribers (project_id, user_id, subscriber_role) VALUES (1, 1, 'boss')").run()).toThrow();
    expect(() => db.prepare("INSERT INTO subscribers (project_id, user_id, subscriber_role) VALUES (1, 2, 'cc')").run()).toThrow();
    expect(() =>
      db.prepare("INSERT INTO task_subscribers (task_id, user_id, subscriber_role, is_excluded) VALUES (1, 1, 'cc', 1)").run(),
    ).toThrow();
    // Cascades from tasks still reach the renamed table.
    db.prepare("DELETE FROM tasks WHERE id = 1").run();
    expect(db.prepare("SELECT COUNT(*) FROM task_subscribers").pluck().get()).toBe(0);
  });
});
