import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate, type DB } from "../src/db/sqlite.js";

function dbAt014(): DB {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  migrate(db, { upTo: "014" });
  db.exec(`INSERT INTO users (id, email, display_name) VALUES (1, 'a@x.com', 'A'), (2, 'b@x.com', 'B');
    INSERT INTO projects (id, owner_id, name, start_date, predicted_end_date) VALUES
      (1, 1, 'Road', '2030-01-07', '2030-03-29'), (2, 1, 'Quiet', '2030-02-04', '2030-04-26');
    INSERT INTO projects (id, owner_id, name, status, start_date, predicted_end_date, personal_owner_id)
      VALUES (3, 1, 'My board', 'active', '2000-01-01', '2099-12-31', 1);
    INSERT INTO project_phases (id, project_id, name, order_index, start_date, end_date) VALUES
      (1, 1, 'General', 0, '2030-01-07', NULL), (2, 1, 'Build', 1, '2030-01-07', NULL), (3, 1, 'Test', 2, '2030-01-07', NULL),
      (4, 2, 'General', 0, '2030-02-04', NULL),
      (5, 3, 'General', 0, '2000-01-01', NULL);`);
  return db;
}

const task = (db: DB, row: Record<string, unknown>) => {
  const full = { project_id: 1, phase_id: 1, owner_id: 1, order_index: 0, status: "todo", parent_id: null, link_group_id: null, completed_at: null, ...row };
  const cols = Object.keys(full);
  db.prepare(`INSERT INTO tasks (${cols.join(", ")}) VALUES (${cols.map((c) => `@${c}`).join(", ")})`).run(full);
};

describe("migration 015", () => {
  it("derives phase dates from tasks, gives empty phases the defaults, and leaves the board undated", () => {
    const db = dbAt014();
    task(db, { id: 1, title: 'a', start_date: "2030-01-08", due_date: "2030-01-18" });
    task(db, { id: 2, title: 'b', start_date: "2030-01-09", due_date: "2030-02-01", order_index: 1 });
    task(db, { id: 3, title: 'personal', project_id: 3, phase_id: 5, start_date: "2030-05-01", due_date: "2030-05-09" });
    migrate(db, { upTo: "015" });
    const phases = db.prepare("SELECT id, start_date, end_date FROM project_phases ORDER BY id").all();
    expect(phases).toEqual([
      { id: 1, start_date: "2030-01-08", end_date: "2030-02-01" }, // earliest start .. latest due
      // Build starts the working day after General ends (Fri 1 Feb -> Mon 4 Feb) and lasts 10 working days.
      { id: 2, start_date: "2030-02-04", end_date: "2030-02-15" },
      { id: 3, start_date: "2030-02-18", end_date: "2030-03-01" },
      // An empty first phase spans its project.
      { id: 4, start_date: "2030-02-04", end_date: "2030-04-26" },
      // Board phases have no dates (a placeholder start and no end).
      { id: 5, start_date: "2000-01-01", end_date: null },
    ]);
  });

  it("turns due dates of open top-level tasks into 09:00 reminders, and drops the old columns", () => {
    const db = dbAt014();
    task(db, { id: 1, title: 'open', start_date: "2030-01-08", due_date: "2030-01-18" });
    task(db, { id: 2, title: 'done', status: "done", start_date: "2030-01-08", due_date: "2030-01-18", completed_at: "2030-01-10T00:00:00.000Z" });
    task(db, { id: 3, title: 'sub', parent_id: 1, start_date: "2030-01-08", due_date: "2030-01-18" });
    task(db, { id: 4, title: 'long gone', start_date: "2020-01-01", due_date: "2020-01-03" });
    db.exec("INSERT INTO notifications (user_id, type, entity_type, entity_id) VALUES (1, 'task_overdue', 'task', 4), (1, 'phase_unblocked', 'phase', 1)");
    migrate(db, { upTo: "015" });
    expect(db.prepare("SELECT id, reminder_at, reminder_sent_for FROM tasks ORDER BY id").all()).toEqual([
      { id: 1, reminder_at: "2030-01-18T09:00", reminder_sent_for: null },
      { id: 2, reminder_at: null, reminder_sent_for: null },
      { id: 3, reminder_at: null, reminder_sent_for: null },
      // Already past: marked as notified so the job doesn't announce it retroactively.
      { id: 4, reminder_at: "2020-01-03T09:00", reminder_sent_for: "2020-01-03T09:00" },
    ]);
    const cols = (db.pragma("table_info(tasks)") as { name: string }[]).map((c) => c.name);
    for (const gone of ["start_date", "due_date", "link_group_id"]) expect(cols).not.toContain(gone);
    for (const added of ["reminder_at", "reminder_sent_for", "stack_id", "twin_id"]) expect(cols).toContain(added);
    // Sub-tasks still hang off their parent, and only the overdue notifications went.
    expect(db.prepare("SELECT parent_id FROM tasks WHERE id = 3").pluck().get()).toBe(1);
    expect(db.prepare("SELECT type FROM notifications").pluck().all()).toEqual(["phase_unblocked"]);
  });

  it("unlinks every group into independent cards with their own sub-task copies, statuses and tags", () => {
    const db = dbAt014();
    db.exec(`INSERT INTO tags (id, name, color) VALUES (1, 'bug', '#112233');
      INSERT INTO task_link_groups (id, holder_task_id) VALUES (1, 10);`);
    task(db, { id: 10, title: 'holder', order_index: 0, start_date: "2030-01-08", due_date: "2030-01-18", link_group_id: 1 });
    task(db, { id: 11, title: 'second', order_index: 1, phase_id: 2, start_date: "2030-02-01", due_date: "2030-02-08", link_group_id: 1 });
    task(db, { id: 12, title: 'third', order_index: 2, start_date: "2030-01-08", due_date: "2030-01-18", link_group_id: 1 });
    task(db, { id: 13, title: 'solo', order_index: 3, start_date: "2030-01-08", due_date: "2030-01-18" });
    task(db, { id: 20, title: 'S1', parent_id: 10, order_index: 0, status: "done", completed_at: "2030-01-09T00:00:00.000Z", start_date: "2030-01-08", due_date: "2030-01-18" });
    task(db, { id: 21, title: 'S2', parent_id: 10, order_index: 1, start_date: "2030-01-08", due_date: "2030-01-18" });
    db.exec(`INSERT INTO task_tags (task_id, tag_id) VALUES (20, 1), (10, 1);
      INSERT INTO subtask_card_status (card_id, subtask_id, status, completed_at) VALUES
        (11, 20, 'todo', NULL), (11, 21, 'done', '2030-02-02T00:00:00.000Z'), (12, 20, 'done', '2030-01-10T00:00:00.000Z'), (12, 21, 'todo', NULL);
      INSERT INTO task_subscribers (task_id, user_id, subscriber_role, is_excluded) VALUES (10, 2, 'cc', 0);`);
    migrate(db, { upTo: "015" });

    // The holder keeps the original rows; every other card gets copies in its own phase.
    const subs = db
      .prepare("SELECT parent_id, phase_id, title, status, completed_at, order_index FROM tasks WHERE parent_id IS NOT NULL ORDER BY parent_id, order_index")
      .all();
    expect(subs).toEqual([
      { parent_id: 10, phase_id: 1, title: "S1", status: "done", completed_at: "2030-01-09T00:00:00.000Z", order_index: 0 },
      { parent_id: 10, phase_id: 1, title: "S2", status: "todo", completed_at: null, order_index: 1 },
      { parent_id: 11, phase_id: 2, title: "S1", status: "todo", completed_at: null, order_index: 0 },
      { parent_id: 11, phase_id: 2, title: "S2", status: "done", completed_at: "2030-02-02T00:00:00.000Z", order_index: 1 },
      { parent_id: 12, phase_id: 1, title: "S1", status: "done", completed_at: "2030-01-10T00:00:00.000Z", order_index: 0 },
      { parent_id: 12, phase_id: 1, title: "S2", status: "todo", completed_at: null, order_index: 1 },
    ]);
    // Tags of a sub-task are copied; the cards keep their own and their subscriber overrides.
    const tagged = db
      .prepare("SELECT t.parent_id FROM task_tags tt JOIN tasks t ON t.id = tt.task_id WHERE t.parent_id IS NOT NULL ORDER BY t.parent_id")
      .pluck()
      .all();
    expect(tagged).toEqual([10, 11, 12]);
    expect(db.prepare("SELECT task_id FROM task_tags WHERE task_id = 10").pluck().all()).toEqual([10]);
    expect(db.prepare("SELECT task_id, user_id FROM task_subscribers").all()).toEqual([{ task_id: 10, user_id: 2 }]);
    // Nothing is linked or stacked, and the link tables are gone.
    expect(db.prepare("SELECT COUNT(*) FROM tasks WHERE stack_id IS NOT NULL OR twin_id IS NOT NULL").pluck().get()).toBe(0);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[];
    expect(tables).not.toContain("task_link_groups");
    expect(tables).not.toContain("subtask_card_status");
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });

  it("runs on a database with no data", () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    migrate(db, { upTo: "015" });
    expect(db.prepare("SELECT COUNT(*) FROM schema_migrations").pluck().get()).toBe(15);
  });
});
