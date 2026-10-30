-- Phase 4.5: tasks lose their start and due dates and get an optional reminder; phases keep their
-- own dates; linked duplicates give way to stacked cards.
--
-- 1. Phases take their current derived dates (the earliest task start to the latest due date).
--    Phases with no tasks get the defaults (see migrationHooks.ts, which runs after this file).
--    Personal-board phases have no dates: the start_date column is NOT NULL, so they keep a fixed
--    placeholder and a NULL end, and the service layer reports both as null.
-- 2. Every linked group is unlinked: the holder keeps the shared sub-task rows, every other
--    member gets its own copies (with that card's status of each sub-task, and the tags).
-- 3. `tasks` is rebuilt without start_date, due_date and link_group_id, with reminder_at,
--    reminder_sent_for (the reminder value that already notified, so changing it re-arms),
--    stack_id (the id shared by the two tasks of a stacked card) and twin_id (the mirrored
--    sub-task in the other section of a stack). Open top-level tasks with a due date get a
--    reminder at 09:00 on that date.
-- 4. The link tables and the overdue notifications are dropped.

UPDATE project_phases
SET start_date = COALESCE((SELECT MIN(t.start_date) FROM tasks t WHERE t.phase_id = project_phases.id), start_date),
    end_date   = (SELECT MAX(t.due_date) FROM tasks t WHERE t.phase_id = project_phases.id)
WHERE project_id NOT IN (SELECT id FROM projects WHERE personal_owner_id IS NOT NULL);

UPDATE project_phases
SET start_date = '2000-01-01', end_date = NULL
WHERE project_id IN (SELECT id FROM projects WHERE personal_owner_id IS NOT NULL);

-- Unlink: each non-holder member gets copies of the group's shared sub-tasks.
CREATE TEMP TABLE sub_copy_map AS
SELECT m.id AS card_id, s.id AS old_id,
       (SELECT COALESCE(MAX(id), 0) FROM tasks)
         + ROW_NUMBER() OVER (ORDER BY m.id, s.order_index, s.id) AS new_id
FROM task_link_groups g
JOIN tasks s ON s.parent_id = g.holder_task_id
JOIN tasks m ON m.link_group_id = g.id AND m.id <> g.holder_task_id;

INSERT INTO tasks (id, project_id, phase_id, parent_id, order_index, owner_id, title, description, status,
                   start_date, due_date, eisenhower_quadrant, quadrant_set_at, completed_at, created_at, updated_at)
SELECT c.new_id, m.project_id, m.phase_id, m.id, s.order_index, s.owner_id, s.title, s.description,
       COALESCE(cs.status, s.status),
       m.start_date, m.due_date, s.eisenhower_quadrant, s.quadrant_set_at,
       CASE WHEN cs.card_id IS NULL THEN s.completed_at ELSE cs.completed_at END,
       s.created_at, s.updated_at
FROM sub_copy_map c
JOIN tasks s ON s.id = c.old_id
JOIN tasks m ON m.id = c.card_id
LEFT JOIN subtask_card_status cs ON cs.card_id = c.card_id AND cs.subtask_id = c.old_id;

INSERT INTO task_tags (task_id, tag_id)
SELECT c.new_id, tt.tag_id FROM sub_copy_map c JOIN task_tags tt ON tt.task_id = c.old_id;

DROP TABLE sub_copy_map;

-- Rebuild tasks.
CREATE TABLE tasks_new (
  id                  INTEGER PRIMARY KEY,
  project_id          INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  phase_id            INTEGER NOT NULL REFERENCES project_phases (id) ON DELETE RESTRICT, -- same project: service layer
  parent_id           INTEGER REFERENCES tasks (id) ON DELETE CASCADE,
  order_index         INTEGER NOT NULL DEFAULT 0,
  owner_id            INTEGER NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  title               TEXT    NOT NULL,
  description         TEXT    NOT NULL DEFAULT '',
  status              TEXT    NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'review', 'done')),
  eisenhower_quadrant TEXT    NOT NULL DEFAULT 'backlog'
                        CHECK (eisenhower_quadrant IN ('do', 'backlog', 'delegate', 'eliminate')),
  quadrant_set_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  reminder_at         TEXT, -- 'YYYY-MM-DDTHH:mm' in the workspace time zone; top-level tasks only
  reminder_sent_for   TEXT, -- the reminder_at value that already notified the owner
  stack_id            INTEGER, -- shared by the two tasks of a stacked card; no foreign key (service layer)
  twin_id             INTEGER, -- the mirrored sub-task in the other section of a stack
  completed_at        TEXT,
  created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- parent_id refers to "tasks" by name, so dropping the old table would cascade-delete every
-- sub-task copied here: copy them without their parent and link them again afterwards.
CREATE TEMP TABLE parent_stash AS SELECT id, parent_id FROM tasks WHERE parent_id IS NOT NULL;

INSERT INTO tasks_new (id, project_id, phase_id, parent_id, order_index, owner_id, title, description, status,
                       eisenhower_quadrant, quadrant_set_at, reminder_at, reminder_sent_for, completed_at, created_at, updated_at)
SELECT id, project_id, phase_id, NULL, order_index, owner_id, title, description, status,
       eisenhower_quadrant, quadrant_set_at,
       CASE WHEN parent_id IS NULL AND status <> 'done' THEN due_date || 'T09:00' END,
       -- Reminders already in the past don't notify retroactively.
       CASE WHEN parent_id IS NULL AND status <> 'done' AND due_date || 'T09:00' <= strftime('%Y-%m-%dT%H:%M', 'now')
            THEN due_date || 'T09:00' END,
       completed_at, created_at, updated_at
FROM tasks;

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
CREATE INDEX idx_tasks_stack ON tasks (stack_id) WHERE stack_id IS NOT NULL;
CREATE INDEX idx_tasks_reminder ON tasks (reminder_at) WHERE reminder_at IS NOT NULL;

DROP TABLE subtask_card_status;
DROP TABLE task_link_groups;

-- The reminder replaces the overdue notification.
DELETE FROM notifications WHERE type = 'task_overdue';
