-- Phase 6.4: the Eisenhower quadrants give way to a shared workspace backlog, a pinned flag and
-- action-based dock targets.
--
-- 1. A task's quadrant becomes:
--    - backlog  -> the task moves into the workspace's shared backlog (outside every project
--                  phase) with its reminder cleared and disabled, and keeps its owner;
--    - do       -> the task gets the pinned flag (Pin also assigns it to the signed-in user when
--                  pinned from the app);
--    - delegate / eliminate -> the task keeps its place and owner and only loses the quadrant.
-- 2. tasks.owner_id becomes nullable: only backlog tasks may be unowned.
-- 3. projects gain `is_backlog`, the one hidden project that holds the backlog's tasks. Its
--    General phase is created here when the workspace already has a user, or lazily on first use.

ALTER TABLE projects ADD COLUMN is_backlog INTEGER NOT NULL DEFAULT 0 CHECK (is_backlog IN (0, 1));
CREATE UNIQUE INDEX idx_projects_backlog ON projects (is_backlog) WHERE is_backlog = 1;

-- The workspace's one backlog project (a hidden project, never shown on the roadmap).
INSERT INTO projects (owner_id, name, description, color_tag, status, start_date, predicted_end_date, is_backlog)
SELECT u.id, 'Backlog', '', '#52525b', 'active', '2000-01-01', '2099-12-31', 1
FROM (SELECT id FROM users ORDER BY id LIMIT 1) u
WHERE NOT EXISTS (SELECT 1 FROM projects WHERE is_backlog = 1);

INSERT INTO project_phases (project_id, name, order_index, start_date, end_date)
SELECT id, 'Backlog', 0, '2000-01-01', NULL FROM projects WHERE is_backlog = 1;

-- Rebuild tasks: drop the quadrant columns, add is_pinned, and let backlog tasks be unowned.
CREATE TABLE tasks_new (
  id                  INTEGER PRIMARY KEY,
  project_id          INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  phase_id            INTEGER NOT NULL REFERENCES project_phases (id) ON DELETE RESTRICT, -- same project: service layer
  parent_id           INTEGER REFERENCES tasks (id) ON DELETE CASCADE,
  order_index         INTEGER NOT NULL DEFAULT 0,
  owner_id            INTEGER REFERENCES users (id) ON DELETE RESTRICT, -- NULL only in the shared backlog
  title               TEXT    NOT NULL,
  description         TEXT    NOT NULL DEFAULT '',
  status              TEXT    NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'review', 'done')),
  is_pinned           INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
  reminder_at         TEXT, -- 'YYYY-MM-DDTHH:mm' in the workspace time zone; top-level tasks only
  reminder_sent_for   TEXT, -- the reminder_at value that already notified the owner
  linked_id           INTEGER, -- shared by the two tasks of a linked sub-tasks card; no foreign key (service layer)
  twin_id             INTEGER, -- the mirrored sub-task in the other section of a linked card
  completed_at        TEXT,
  created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- parent_id refers to "tasks" by name, so dropping the old table would cascade-delete every
-- sub-task: copy them without their parent and link them again afterwards.
CREATE TEMP TABLE parent_stash AS SELECT id, parent_id FROM tasks WHERE parent_id IS NOT NULL;

INSERT INTO tasks_new (id, project_id, phase_id, parent_id, order_index, owner_id, title, description, status,
                       is_pinned, reminder_at, reminder_sent_for, linked_id, twin_id, completed_at, created_at, updated_at)
SELECT t.id,
       CASE WHEN t.eisenhower_quadrant = 'backlog' THEN b.project_id ELSE t.project_id END,
       CASE WHEN t.eisenhower_quadrant = 'backlog' THEN b.phase_id ELSE t.phase_id END,
       NULL,
       CASE WHEN t.eisenhower_quadrant = 'backlog'
            THEN ROW_NUMBER() OVER (ORDER BY t.updated_at, t.id)
            ELSE t.order_index END,
       t.owner_id, t.title, t.description, t.status,
       CASE WHEN t.eisenhower_quadrant = 'do' THEN 1 ELSE 0 END,
       CASE WHEN t.eisenhower_quadrant = 'backlog' THEN NULL ELSE t.reminder_at END,
       CASE WHEN t.eisenhower_quadrant = 'backlog' THEN NULL ELSE t.reminder_sent_for END,
       t.linked_id, t.twin_id, t.completed_at, t.created_at, t.updated_at
FROM tasks t
LEFT JOIN (
  SELECT p.id AS project_id, ph.id AS phase_id FROM projects p
  JOIN project_phases ph ON ph.project_id = p.id
  WHERE p.is_backlog = 1 ORDER BY ph.order_index, ph.id LIMIT 1
) b;

-- Dropping tasks cascades into the tables that reference it (FK enforcement cannot be toggled
-- inside a transaction), so stash those rows and restore them after the rename.
CREATE TEMP TABLE task_subscribers_stash AS SELECT * FROM task_subscribers;
CREATE TEMP TABLE task_tags_stash AS SELECT * FROM task_tags;
DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;
UPDATE tasks SET parent_id = (SELECT p.parent_id FROM parent_stash p WHERE p.id = tasks.id) WHERE id IN (SELECT id FROM parent_stash);
DROP TABLE parent_stash;
INSERT INTO task_subscribers SELECT * FROM task_subscribers_stash;
INSERT INTO task_tags SELECT * FROM task_tags_stash;
DROP TABLE task_subscribers_stash;
DROP TABLE task_tags_stash;

CREATE INDEX idx_tasks_project ON tasks (project_id);
CREATE INDEX idx_tasks_phase ON tasks (phase_id, order_index);
CREATE INDEX idx_tasks_owner ON tasks (owner_id);
CREATE INDEX idx_tasks_parent ON tasks (parent_id);
CREATE INDEX idx_tasks_linked ON tasks (linked_id) WHERE linked_id IS NOT NULL;
CREATE INDEX idx_tasks_reminder ON tasks (reminder_at) WHERE reminder_at IS NOT NULL;
CREATE INDEX idx_tasks_pinned ON tasks (owner_id, is_pinned) WHERE is_pinned = 1;

-- Audit snapshots keep working with the rebuilt table: old quadrant keys are ignored, and a
-- missing is_pinned defaults to false when undo restores an older row.
UPDATE audit_log SET old_values = REPLACE(old_values, '"eisenhower_quadrant":', '"ignored_quadrant":') WHERE old_values LIKE '%"eisenhower_quadrant":%';
UPDATE audit_log SET new_values = REPLACE(new_values, '"eisenhower_quadrant":', '"ignored_quadrant":') WHERE new_values LIKE '%"eisenhower_quadrant":%';
UPDATE audit_log SET old_values = REPLACE(old_values, '"quadrant_set_at":', '"ignored_quadrant_set_at":') WHERE old_values LIKE '%"quadrant_set_at":%';
UPDATE audit_log SET new_values = REPLACE(new_values, '"quadrant_set_at":', '"ignored_quadrant_set_at":') WHERE new_values LIKE '%"quadrant_set_at":%';
