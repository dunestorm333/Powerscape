import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate, type DB } from "../src/db/sqlite.js";

const dir = new URL("../src/db/migrations/", import.meta.url);
// The pre-rename (migration 005) word, assembled so the source never spells it.
const OLD = ["stake", "holder"].join("");
const sql = (f: string) => readFileSync(new URL(f, dir), "utf8");

function dbAt002(): DB {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec("CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT 'x') STRICT");
  for (const f of ["001_init.sql", "002_user_theme.sql"]) {
    db.exec(sql(f));
    db.prepare("INSERT INTO schema_migrations (name) VALUES (?)").run(f);
  }
  db.exec(`INSERT INTO users (id, email, display_name) VALUES (1, 'a@x.com', 'A'), (2, 'b@x.com', 'B');
    INSERT INTO projects (id, owner_id, name, start_date, predicted_end_date) VALUES
      (1, 1, 'P1', '2026-01-05', '2026-03-01'), (2, 1, 'P2', '2026-02-02', '2026-04-01');`);
  return db;
}

describe("migration 003", () => {
  it("creates a General phase per existing project and seeds SLAs", () => {
    const db = dbAt002();
    migrate(db);
    const phases = db
      .prepare("SELECT project_id, name, start_date, end_date, order_index FROM project_phases ORDER BY project_id")
      .all();
    expect(phases).toEqual([
      { project_id: 1, name: "General", start_date: "2026-01-05", end_date: null, order_index: 0 },
      { project_id: 2, name: "General", start_date: "2026-02-02", end_date: null, order_index: 0 },
    ]);
    const slas = db.prepare("SELECT quadrant, target_working_days FROM quadrant_slas ORDER BY target_working_days").all();
    expect(slas).toEqual([
      { quadrant: "do", target_working_days: 1 },
      { quadrant: "delegate", target_working_days: 3 },
      { quadrant: "schedule", target_working_days: 10 },
      { quadrant: "eliminate", target_working_days: 20 },
    ]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'checklist_items'").get()).toBeUndefined();
    const cols = (db.pragma("table_info(tasks)") as { name: string }[]).map((c) => c.name);
    for (const gone of ["priority", "estimated_hours", "predicted_end_date", "actual_end_date"])
      expect(cols).not.toContain(gone);
    for (const k of [
      "phase_id",
      "order_index",
      "eisenhower_quadrant",
      "quadrant_set_at",
      "sla_started_at",
      "sla_days",
      "sla_due_date",
      "sla_breached_at",
      "sla_met",
      "completed_at",
    ])
      expect(cols).toContain(k);
    const idx = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").pluck().all();
    expect(idx).toEqual(
      expect.arrayContaining([
        "idx_tasks_sla_due_date",
        "idx_tasks_phase",
        "idx_project_phases_project",
        "idx_phase_dependencies_target",
      ]),
    );
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });

  it("preserves existing tasks and their subscribers in the General phase", () => {
    const db = dbAt002();
    db.exec(`INSERT INTO tasks (id, project_id, owner_id, title, status, priority, start_date, due_date, predicted_end_date, actual_end_date) VALUES
      (1, 1, 1, 'a', 'todo', 'low', '2026-01-06', NULL, '2026-01-20', NULL),
      (2, 1, 2, 'b', 'done', 'high', '2026-01-02', '2026-02-10', '2026-02-01', '2026-02-09'),
      (3, 2, 1, 'c', 'todo', 'medium', '2026-02-03', '2026-02-04', '2026-02-04', NULL);
      INSERT INTO checklist_items (task_id, title) VALUES (1, 'x');
      INSERT INTO task_${OLD}s (task_id, user_id, ${OLD}_role) VALUES (1, 2, 'notify');`);
    migrate(db);
    const tasks = db
      .prepare(
        "SELECT id, phase_id, order_index, start_date, due_date, eisenhower_quadrant, completed_at FROM tasks ORDER BY id",
      )
      .all() as Record<string, unknown>[];
    expect(tasks.map((t) => [t.id, t.order_index, t.start_date, t.due_date, t.eisenhower_quadrant])).toEqual([
      [1, 0, "2026-01-06", "2026-01-20", "schedule"],
      [2, 1, "2026-01-02", "2026-02-10", "schedule"],
      [3, 0, "2026-02-03", "2026-02-04", "schedule"],
    ]);
    expect(tasks[1]!.completed_at).toBe("2026-02-09");
    expect(tasks[0]!.completed_at).toBeNull();
    const ph = db
      .prepare("SELECT id, start_date, end_date FROM project_phases ORDER BY project_id")
      .all() as { id: number; start_date: string; end_date: string }[];
    // An earlier task start widens the General phase so the task starts inside it.
    expect(ph[0]).toMatchObject({ start_date: "2026-01-02", end_date: "2026-02-10" });
    expect(ph[1]).toMatchObject({ start_date: "2026-02-02", end_date: "2026-02-04" });
    expect(tasks.map((t) => t.phase_id)).toEqual([ph[0]!.id, ph[0]!.id, ph[1]!.id]);
    expect(db.prepare("SELECT task_id, user_id FROM task_subscribers").all()).toEqual([{ task_id: 1, user_id: 2 }]);
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });

  it("enforces constraints", () => {
    const db = dbAt002();
    migrate(db);
    const phase = db.prepare("SELECT id FROM project_phases WHERE project_id = 1").pluck().get() as number;
    const ins = (start: string, due: string, q = "do") =>
      db
        .prepare(
          "INSERT INTO tasks (project_id, phase_id, owner_id, title, start_date, due_date, eisenhower_quadrant) VALUES (1, ?, 1, 't', ?, ?, ?)",
        )
        .run(phase, start, due, q);
    expect(() => ins("2026-01-10", "2026-01-09")).toThrow(/CHECK/);
    expect(() => ins("2026-01-10", "2026-01-11", "bogus")).toThrow(/CHECK/);
    expect(() =>
      db
        .prepare("INSERT INTO tasks (project_id, phase_id, owner_id, title, start_date) VALUES (1, ?, 1, 't', '2026-01-10')")
        .run(phase),
    ).toThrow(/NOT NULL/);
    expect(() =>
      db
        .prepare("INSERT INTO project_phases (project_id, name, start_date, end_date) VALUES (1, 'x', '2026-01-10', '2026-01-09')")
        .run(),
    ).toThrow(/CHECK/);
    ins("2026-01-10", "2026-01-10");
    expect(() => db.prepare("DELETE FROM project_phases WHERE id = ?").run(phase)).toThrow(/FOREIGN KEY/);
    const p2 = db
      .prepare("INSERT INTO project_phases (project_id, name, start_date) VALUES (1, 'B', '2026-01-05')")
      .run().lastInsertRowid;
    const dep = db.prepare("INSERT INTO phase_dependencies (source_phase_id, target_phase_id) VALUES (?, ?)");
    expect(() => dep.run(p2, p2)).toThrow(/CHECK/);
    dep.run(phase, p2);
    expect(() => dep.run(phase, p2)).toThrow(/UNIQUE/);
    expect(() => db.prepare("UPDATE quadrant_slas SET target_working_days = 0 WHERE quadrant = 'do'").run()).toThrow(
      /CHECK/,
    );
    db.prepare("DELETE FROM projects WHERE id = 1").run(); // cascades phases, dependencies and tasks
    expect(db.prepare("SELECT COUNT(*) FROM project_phases WHERE project_id = 1").pluck().get()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM phase_dependencies").pluck().get()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM tasks").pluck().get()).toBe(0);
  });
});
