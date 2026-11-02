import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate, type DB } from "../src/db/sqlite.js";

function dbAt015(): DB {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  migrate(db, { upTo: "015" });
  db.exec(`INSERT INTO users (id, email, display_name) VALUES (1, 'a@x.com', 'A');
    INSERT INTO projects (id, owner_id, name, start_date, predicted_end_date) VALUES (1, 1, 'Road', '2030-01-07', '2030-03-29');
    INSERT INTO project_phases (id, project_id, name, order_index, start_date, end_date) VALUES (1, 1, 'General', 0, '2030-01-07', '2030-03-29');
    INSERT INTO tasks (id, project_id, phase_id, owner_id, title, order_index, stack_id) VALUES
      (1, 1, 1, 1, 'Top', 0, 1), (2, 1, 1, 1, 'Top (copy)', 1, 1), (3, 1, 1, 1, 'Solo', 2, NULL);`);
  return db;
}

describe("migration 016", () => {
  it("renames the stack column and index to linked, keeping every value", () => {
    const db = dbAt015();
    migrate(db);
    const cols = (db.pragma("table_info(tasks)") as { name: string }[]).map((c) => c.name);
    expect(cols).toContain("linked_id");
    expect(cols).not.toContain("stack_id");
    expect(db.prepare("SELECT id, linked_id FROM tasks ORDER BY id").all()).toEqual([
      { id: 1, linked_id: 1 },
      { id: 2, linked_id: 1 },
      { id: 3, linked_id: null },
    ]);
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'tasks'").pluck().all();
    expect(indexes).toContain("idx_tasks_linked");
    expect(indexes).not.toContain("idx_tasks_stack");
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });

  it("runs on a database with no data", () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    migrate(db);
    expect(db.prepare("SELECT COUNT(*) FROM schema_migrations").pluck().get()).toBe(16);
  });

  it("rewrites the column name in audit snapshots so old entries stay undoable, and leaves actions alone", () => {
    const db = dbAt015();
    const snap = '{"id":2,"title":"Top (copy)","stack_id":1,"twin_id":null}';
    const insert = db.prepare(
      "INSERT INTO audit_log (user_id, batch_id, action, entity_type, entity_id, old_values, new_values) VALUES (1, ?, ?, 'task', 2, ?, ?)",
    );
    insert.run("b1", "task_updated", snap.replace('"stack_id":1', '"stack_id":null'), snap);
    insert.run("b2", "task_created", null, snap);
    migrate(db);
    const rows = db.prepare("SELECT action, old_values, new_values FROM audit_log ORDER BY id").all() as {
      action: string;
      old_values: string | null;
      new_values: string | null;
    }[];
    expect(rows.map((r) => r.action)).toEqual(["task_updated", "task_created"]);
    expect(rows[0]!.old_values).toContain('"linked_id":null');
    expect(rows[0]!.new_values).toContain('"linked_id":1');
    expect(rows[1]!.old_values).toBeNull();
    expect(JSON.stringify(rows)).not.toContain("stack_id");
  });
});
