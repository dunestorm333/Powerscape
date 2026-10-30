import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate, type DB } from "../src/db/sqlite.js";

const dir = new URL("../src/db/migrations/", import.meta.url);
const sql = (f: string) => readFileSync(new URL(f, dir), "utf8");

function dbAt011(): DB {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec("CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT 'x') STRICT");
  for (let i = 1; i <= 11; i++) {
    const f = `${String(i).padStart(3, "0")}_`;
    const file = [
      "001_init.sql", "002_user_theme.sql", "003_phases_tasks.sql", "004_sla_notifications.sql", "005_subscribers.sql",
      "006_project_owners.sql", "007_due_status.sql", "008_single_owner.sql", "009_subtasks.sql", "010_personal_tasks.sql", "011_tags.sql",
    ][i - 1]!;
    expect(file.startsWith(f)).toBe(true);
    db.exec(sql(file));
    db.prepare("INSERT INTO schema_migrations (name) VALUES (?)").run(file);
  }
  return db;
}

describe("migration 012", () => {
  it("turns personal tasks (and tags) into real tasks in a hidden project per user, then drops the old tables", () => {
    const db = dbAt011();
    db.exec(`INSERT INTO users (id, email, display_name) VALUES (1, 'a@x.com', 'A'), (2, 'b@x.com', 'B'), (3, 'c@x.com', 'C');
      INSERT INTO projects (id, owner_id, name, start_date, predicted_end_date) VALUES (1, 1, 'Road', '2030-01-07', '2030-03-01');
      INSERT INTO project_phases (id, project_id, name, order_index, start_date) VALUES (1, 1, 'G', 0, '2030-01-07');
      INSERT INTO tasks (id, project_id, phase_id, owner_id, title, order_index, start_date, due_date)
        VALUES (1, 1, 1, 1, 'Existing', 0, '2030-01-07', '2030-01-09');
      INSERT INTO tags (id, name, color) VALUES (1, 'home', '#112233'), (2, 'work', '#445566');
      INSERT INTO personal_tasks (id, owner_id, title, description, status, due_date, order_index, completed_at, created_at, updated_at)
        VALUES (1, 1, 'Done thing', 'd', 'done', '2030-02-01', 0, '2030-02-02T00:00:00.000Z', '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z'),
               (2, 1, 'Todo B', '', 'todo', NULL, 1, NULL, '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z'),
               (3, 1, 'Todo A', '', 'todo', '2030-03-05', 0, NULL, '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z'),
               (4, 2, 'Bob review', 'x', 'review', '2030-04-01', 0, NULL, '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z');
      INSERT INTO personal_task_tags (personal_task_id, tag_id) VALUES (1, 1), (3, 1), (3, 2), (4, 2);`);
    migrate(db, { upTo: "012" });

    const projects = db.prepare("SELECT owner_id, personal_owner_id, status, start_date, predicted_end_date FROM projects WHERE personal_owner_id IS NOT NULL ORDER BY owner_id").all();
    expect(projects).toEqual([
      { owner_id: 1, personal_owner_id: 1, status: "active", start_date: "2000-01-01", predicted_end_date: "2099-12-31" },
      { owner_id: 2, personal_owner_id: 2, status: "active", start_date: "2000-01-01", predicted_end_date: "2099-12-31" },
    ]);
    // Users without personal tasks get no project (it is created lazily).
    expect(db.prepare("SELECT COUNT(*) FROM projects WHERE personal_owner_id = 3").pluck().get()).toBe(0);
    expect(db.prepare("SELECT personal_owner_id FROM projects WHERE id = 1").pluck().get()).toBeNull();

    const rows = db
      .prepare(
        `SELECT t.title, t.owner_id, t.status, t.start_date, t.due_date, t.order_index, t.eisenhower_quadrant AS q, t.completed_at, t.description,
                (SELECT group_concat(tg.name) FROM task_tags tt JOIN tags tg ON tg.id = tt.tag_id WHERE tt.task_id = t.id) AS tags,
                ph.name AS phase, p.personal_owner_id AS po
         FROM tasks t JOIN projects p ON p.id = t.project_id JOIN project_phases ph ON ph.id = t.phase_id
         WHERE p.personal_owner_id IS NOT NULL ORDER BY t.owner_id, t.order_index`,
      )
      .all() as Record<string, unknown>[];
    const today = db.prepare("SELECT date('now')").pluck().get();
    expect(rows.map((r) => [r.title, r.owner_id, r.status, r.start_date, r.due_date, r.order_index, r.tags])).toEqual([
      ["Todo A", 1, "todo", "2030-03-05", "2030-03-05", 0, "home,work"],
      ["Todo B", 1, "todo", today, today, 1, null],
      ["Done thing", 1, "done", "2030-02-01", "2030-02-01", 2, "home"],
      ["Bob review", 2, "review", "2030-04-01", "2030-04-01", 0, "work"],
    ]);
    expect(rows.every((r) => r.q === "backlog" && r.phase === "General")).toBe(true);
    expect(rows.find((r) => r.title === "Done thing")).toMatchObject({ completed_at: "2030-02-02T00:00:00.000Z", description: "d" });

    // Phase dates are derived from the tasks, like the service layer does.
    expect(
      db.prepare("SELECT start_date, end_date FROM project_phases WHERE project_id = (SELECT id FROM projects WHERE personal_owner_id = 2)").get(),
    ).toEqual({ start_date: "2030-04-01", end_date: "2030-04-01" });

    const names = db.prepare("SELECT name FROM sqlite_master").pluck().all() as string[];
    expect(names).not.toContain("personal_tasks");
    expect(names).not.toContain("personal_task_tags");
    // The existing roadmap task keeps its id and has no tags.
    expect(db.prepare("SELECT title FROM tasks WHERE id = 1").pluck().get()).toBe("Existing");
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });

  it("works on a database without personal tasks", () => {
    const db = dbAt011();
    migrate(db, { upTo: "012" });
    expect(db.prepare("SELECT COUNT(*) FROM projects").pluck().get()).toBe(0);
  });

  it("allows one personal project per user only", () => {
    const db = dbAt011();
    migrate(db, { upTo: "012" });
    db.exec("INSERT INTO users (id, email, display_name) VALUES (1, 'a@x.com', 'A')");
    const ins = "INSERT INTO projects (owner_id, name, start_date, predicted_end_date, personal_owner_id) VALUES (1, 'p', '2000-01-01', '2099-12-31', 1)";
    db.exec(ins);
    expect(() => db.exec(ins)).toThrow();
  });
});
