import { readdirSync, readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate } from "../src/db/sqlite.js";

const dir = new URL("../src/db/migrations/", import.meta.url);

describe("migration 014", () => {
  it("backfills every non-holder member of an existing link with the sub-task's current status", () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    db.exec("CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT 'x') STRICT");
    for (const file of readdirSync(dir).filter((f) => /^\d+_/.test(f)).sort()) {
      if (file.startsWith("014")) continue;
      db.exec(readFileSync(new URL(file, dir), "utf8"));
      db.prepare("INSERT INTO schema_migrations (name) VALUES (?)").run(file);
    }
    db.exec(`INSERT INTO users (id, email, display_name) VALUES (1, 'a@x.com', 'A');
      INSERT INTO projects (id, owner_id, name, start_date, predicted_end_date) VALUES (1, 1, 'P', '2030-01-07', '2030-03-01');
      INSERT INTO project_phases (id, project_id, name, order_index, start_date) VALUES (1, 1, 'G', 0, '2030-01-07');
      INSERT INTO task_link_groups (id, holder_task_id) VALUES (1, 1);
      INSERT INTO tasks (id, project_id, phase_id, owner_id, title, order_index, start_date, due_date, link_group_id)
        VALUES (1, 1, 1, 1, 'H', 0, '2030-01-07', '2030-01-09', 1), (2, 1, 1, 1, 'M2', 1, '2030-01-07', '2030-01-09', 1),
               (3, 1, 1, 1, 'M3', 2, '2030-01-07', '2030-01-09', 1), (4, 1, 1, 1, 'Solo', 3, '2030-01-07', '2030-01-09', NULL);
      INSERT INTO tasks (id, project_id, phase_id, parent_id, owner_id, title, order_index, status, completed_at, start_date, due_date)
        VALUES (5, 1, 1, 1, 1, 'S1', 0, 'done', '2030-01-08T00:00:00.000Z', '2030-01-07', '2030-01-09'),
               (6, 1, 1, 1, 1, 'S2', 1, 'todo', NULL, '2030-01-07', '2030-01-09'),
               (7, 1, 1, 4, 1, 'Unshared', 0, 'done', NULL, '2030-01-07', '2030-01-09');`);
    migrate(db);
    const rows = db.prepare("SELECT card_id, subtask_id, status, completed_at FROM subtask_card_status ORDER BY card_id, subtask_id").all();
    expect(rows).toEqual([
      { card_id: 2, subtask_id: 5, status: "done", completed_at: "2030-01-08T00:00:00.000Z" },
      { card_id: 2, subtask_id: 6, status: "todo", completed_at: null },
      { card_id: 3, subtask_id: 5, status: "done", completed_at: "2030-01-08T00:00:00.000Z" },
      { card_id: 3, subtask_id: 6, status: "todo", completed_at: null },
    ]);
  });
});
