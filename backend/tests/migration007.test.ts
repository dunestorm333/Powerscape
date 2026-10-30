import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate, type DB } from "../src/db/sqlite.js";

const dir = new URL("../src/db/migrations/", import.meta.url);
const sql = (f: string) => readFileSync(new URL(f, dir), "utf8");

function dbAt006(): DB {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec("CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT 'x') STRICT");
  for (const f of ["001_init.sql", "002_user_theme.sql", "003_phases_tasks.sql", "004_sla_notifications.sql", "005_subscribers.sql", "006_project_owners.sql"]) {
    db.exec(sql(f));
    db.prepare("INSERT INTO schema_migrations (name) VALUES (?)").run(f);
  }
  return db;
}

describe("migration 007", () => {
  it("drops the SLA columns and table, keeps tasks, and turns Schedule into Backlog", () => {
    const db = dbAt006();
    db.exec(`INSERT INTO users (id, email, display_name) VALUES (1, 'a@x.com', 'A'), (2, 'b@x.com', 'B');
      INSERT INTO projects (id, owner_id, name, start_date, predicted_end_date) VALUES (1, 1, 'P', '2026-01-05', '2026-03-01');
      INSERT INTO project_phases (id, project_id, name, order_index, start_date) VALUES (1, 1, 'G', 0, '2026-01-05');
      INSERT INTO tasks (id, project_id, phase_id, owner_id, title, order_index, start_date, due_date, eisenhower_quadrant, sla_days, sla_due_date, sla_met)
        VALUES (1, 1, 1, 1, 'S', 0, '2026-01-05', '2026-01-09', 'schedule', 10, '2026-01-19', 1),
               (2, 1, 1, 2, 'D', 1, '2026-01-05', '2026-01-09', 'do', 1, '2026-01-06', 0),
               (3, 1, 1, 1, 'X', 2, '2026-01-05', '2026-01-09', 'delegate', 3, NULL, NULL),
               (4, 1, 1, 1, 'E', 3, '2026-01-05', '2026-01-09', 'eliminate', 20, NULL, NULL);
      INSERT INTO task_subscribers (id, task_id, user_id, subscriber_role, is_excluded) VALUES (9, 1, 2, 'cc', 0);
      INSERT INTO audit_log (user_id, batch_id, action, entity_type, entity_id, old_values, new_values)
        VALUES (1, 'b', 'task_updated', 'task', 1, '{"id":1,"eisenhower_quadrant":"schedule"}', '{"id":1,"eisenhower_quadrant":"do"}');`);
    migrate(db, { upTo: "007" });

    expect(db.prepare("SELECT id, title, owner_id, eisenhower_quadrant FROM tasks ORDER BY id").all()).toEqual([
      { id: 1, title: "S", owner_id: 1, eisenhower_quadrant: "backlog" },
      { id: 2, title: "D", owner_id: 2, eisenhower_quadrant: "do" },
      { id: 3, title: "X", owner_id: 1, eisenhower_quadrant: "delegate" },
      { id: 4, title: "E", owner_id: 1, eisenhower_quadrant: "eliminate" },
    ]);
    const cols = (db.prepare("PRAGMA table_info(tasks)").all() as { name: string }[]).map((c) => c.name);
    expect(cols.filter((c) => c.startsWith("sla"))).toEqual([]);
    const names = db.prepare("SELECT name FROM sqlite_master").pluck().all() as string[];
    expect(names).not.toContain("quadrant_slas");
    expect(names).not.toContain("idx_tasks_sla_due_date");
    expect(names).toEqual(expect.arrayContaining(["idx_tasks_project", "idx_tasks_phase", "idx_tasks_owner"]));
    expect(db.prepare("SELECT task_id, user_id FROM task_subscribers").all()).toEqual([{ task_id: 1, user_id: 2 }]);
    expect(db.pragma("foreign_key_check")).toEqual([]);

    // Old snapshots name the quadrant Backlog, so they stay undoable.
    expect(db.prepare("SELECT old_values, new_values FROM audit_log").get()).toEqual({
      old_values: '{"id":1,"eisenhower_quadrant":"backlog"}',
      new_values: '{"id":1,"eisenhower_quadrant":"do"}',
    });

    // The new default and constraint.
    db.exec("INSERT INTO tasks (project_id, phase_id, owner_id, title, start_date, due_date) VALUES (1, 1, 1, 'N', '2026-01-05', '2026-01-06')");
    expect(db.prepare("SELECT eisenhower_quadrant FROM tasks WHERE title = 'N'").pluck().get()).toBe("backlog");
    expect(() => db.exec("UPDATE tasks SET eisenhower_quadrant = 'schedule' WHERE id = 1")).toThrow();
  });
});
