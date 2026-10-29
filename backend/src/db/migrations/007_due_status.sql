-- Phase 3.7: SLAs go. Tasks keep their dates and quadrant; the SLA columns, the SLA presets
-- table and the SLA indexes are dropped, and the Schedule quadrant becomes Backlog.

DROP TABLE quadrant_slas;

CREATE TABLE tasks_new (
  id                  INTEGER PRIMARY KEY,
  project_id          INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  phase_id            INTEGER NOT NULL REFERENCES project_phases (id) ON DELETE RESTRICT, -- same project: service layer
  order_index         INTEGER NOT NULL DEFAULT 0,
  owner_id            INTEGER NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  title               TEXT    NOT NULL,
  description         TEXT    NOT NULL DEFAULT '',
  status              TEXT    NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'review', 'done')),
  start_date          TEXT    NOT NULL,
  due_date            TEXT    NOT NULL,
  eisenhower_quadrant TEXT    NOT NULL DEFAULT 'backlog'
                        CHECK (eisenhower_quadrant IN ('do', 'backlog', 'delegate', 'eliminate')),
  quadrant_set_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  completed_at        TEXT,
  created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (due_date >= start_date)
) STRICT;

INSERT INTO tasks_new (id, project_id, phase_id, order_index, owner_id, title, description, status,
                       start_date, due_date, eisenhower_quadrant, quadrant_set_at, completed_at,
                       created_at, updated_at)
SELECT id, project_id, phase_id, order_index, owner_id, title, description, status,
       start_date, due_date,
       CASE eisenhower_quadrant WHEN 'schedule' THEN 'backlog' ELSE eisenhower_quadrant END,
       quadrant_set_at, completed_at, created_at, updated_at
FROM tasks;

-- Dropping tasks cascades into task_subscribers (FK enforcement cannot be toggled inside a
-- transaction), so stash those rows and restore them after the rename.
CREATE TEMP TABLE task_subscribers_stash AS SELECT * FROM task_subscribers;
DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;
INSERT INTO task_subscribers SELECT * FROM task_subscribers_stash;
DROP TABLE task_subscribers_stash;

CREATE INDEX idx_tasks_project ON tasks (project_id);
CREATE INDEX idx_tasks_phase ON tasks (phase_id, order_index);
CREATE INDEX idx_tasks_owner ON tasks (owner_id);

-- Earlier changes stay undoable: their snapshots name the quadrant Backlog now.
UPDATE audit_log SET old_values = REPLACE(old_values, '"eisenhower_quadrant":"schedule"', '"eisenhower_quadrant":"backlog"')
 WHERE entity_type = 'task' AND old_values LIKE '%"eisenhower_quadrant":"schedule"%';
UPDATE audit_log SET new_values = REPLACE(new_values, '"eisenhower_quadrant":"schedule"', '"eisenhower_quadrant":"backlog"')
 WHERE entity_type = 'task' AND new_values LIKE '%"eisenhower_quadrant":"schedule"%';
