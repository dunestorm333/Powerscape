-- Phase 4: the personal Kanban board. Personal tasks belong to one user, live outside the
-- roadmap (no project or phase) and have no start date; moving one to or from the roadmap
-- converts it between this table and `tasks`.
CREATE TABLE personal_tasks (
  id           INTEGER PRIMARY KEY,
  owner_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title        TEXT    NOT NULL,
  description  TEXT    NOT NULL DEFAULT '',
  status       TEXT    NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'review', 'done')),
  due_date     TEXT,
  order_index  INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX idx_personal_tasks_owner ON personal_tasks (owner_id, status, order_index);
