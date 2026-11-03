import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate, type DB } from "../src/db/sqlite.js";

function dbAt016(): DB {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  migrate(db, { upTo: "016" });
  db.exec(`INSERT INTO users (id, email, display_name) VALUES (1, 'a@x.com', 'A'), (2, 'b@x.com', 'B');
    INSERT INTO projects (id, owner_id, name, start_date, predicted_end_date) VALUES (1, 1, 'Road', '2030-01-07', '2030-03-29');
    INSERT INTO project_phases (id, project_id, name, order_index, start_date, end_date) VALUES (1, 1, 'General', 0, '2030-01-07', '2030-03-29');`);
  return db;
}

const task = (db: DB, row: Record<string, unknown>) => {
  const full = {
    project_id: 1,
    phase_id: 1,
    owner_id: 1,
    order_index: 0,
    status: "todo",
    title: "T",
    eisenhower_quadrant: "backlog",
    description: "",
    parent_id: null,
    ...row,
  };
  const cols = Object.keys(full);
  db.prepare(`INSERT INTO tasks (${cols.join(", ")}) VALUES (${cols.map((c) => `@${c}`).join(", ")})`).run(full);
};

describe("migration 017", () => {
  it("moves Backlog tasks into the shared backlog, pins Do, and drops the quadrants", () => {
    const db = dbAt016();
    task(db, { id: 1, title: "Backlog", eisenhower_quadrant: "backlog", order_index: 0, owner_id: 1, reminder_at: "2030-01-10T09:00", reminder_sent_for: "2030-01-10T09:00" });
    task(db, { id: 2, title: "Do", eisenhower_quadrant: "do", order_index: 1, owner_id: 2 });
    task(db, { id: 3, title: "Delegate", eisenhower_quadrant: "delegate", order_index: 2, owner_id: 2 });
    task(db, { id: 4, title: "Eliminate", eisenhower_quadrant: "eliminate", order_index: 3, owner_id: 1 });
    task(db, { id: 5, title: "Sub", eisenhower_quadrant: "backlog", parent_id: 1, order_index: 0, owner_id: 1 });

    migrate(db);

    const backlog = db.prepare("SELECT id FROM projects WHERE is_backlog = 1").pluck().get() as number;
    const backlogPhase = db.prepare("SELECT id FROM project_phases WHERE project_id = ?").pluck().get(backlog) as number;
    const rows = db.prepare("SELECT id, project_id, phase_id, owner_id, title, is_pinned, reminder_at FROM tasks ORDER BY id").all();
    expect(rows).toEqual([
      { id: 1, project_id: backlog, phase_id: backlogPhase, owner_id: 1, title: "Backlog", is_pinned: 0, reminder_at: null },
      { id: 2, project_id: 1, phase_id: 1, owner_id: 2, title: "Do", is_pinned: 1, reminder_at: null },
      { id: 3, project_id: 1, phase_id: 1, owner_id: 2, title: "Delegate", is_pinned: 0, reminder_at: null },
      { id: 4, project_id: 1, phase_id: 1, owner_id: 1, title: "Eliminate", is_pinned: 0, reminder_at: null },
      { id: 5, project_id: backlog, phase_id: backlogPhase, owner_id: 1, title: "Sub", is_pinned: 0, reminder_at: null },
    ]);
    // The sub-task still hangs off its parent.
    expect(db.prepare("SELECT parent_id FROM tasks WHERE id = 5").pluck().get()).toBe(1);
    const cols = (db.pragma("table_info(tasks)") as { name: string }[]).map((c) => c.name);
    expect(cols).not.toContain("eisenhower_quadrant");
    expect(cols).not.toContain("quadrant_set_at");
    expect(cols).toContain("is_pinned");
    // owner_id is nullable now (the service allows it only for backlog tasks).
    const owner = (db.pragma("table_info(tasks)") as { name: string; notnull: number }[]).find((c) => c.name === "owner_id")!;
    expect(owner.notnull).toBe(0);
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });

  it("runs on a database with no data, creating no backlog project without a user", () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    migrate(db);
    expect(db.prepare("SELECT COUNT(*) FROM schema_migrations").pluck().get()).toBe(17);
    expect(db.prepare("SELECT COUNT(*) FROM projects WHERE is_backlog = 1").pluck().get()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM tasks").pluck().get()).toBe(0);
  });
});
