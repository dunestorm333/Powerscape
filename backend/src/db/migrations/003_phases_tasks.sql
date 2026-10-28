-- Phase 3: phases, rebuilt tasks, phase dependencies and SLA presets. See docs/PROJECT_PLAN.md §4.1/§4.2.
-- stakeholders, task_stakeholders and notifications already exist from 001 and match the spec.

DROP TABLE checklist_items;

CREATE TABLE project_phases (
  id           INTEGER PRIMARY KEY,
  project_id   INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  name         TEXT    NOT NULL,
  description  TEXT    NOT NULL DEFAULT '',
  order_index  INTEGER NOT NULL DEFAULT 0,
  start_date   TEXT    NOT NULL,
  end_date     TEXT, -- derived by the service layer: latest task due_date, NULL while empty
  unblocked_at TEXT,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (end_date IS NULL OR end_date >= start_date)
) STRICT;
CREATE INDEX idx_project_phases_project ON project_phases (project_id, order_index);

CREATE TABLE phase_dependencies (
  id              INTEGER PRIMARY KEY,
  source_phase_id INTEGER NOT NULL REFERENCES project_phases (id) ON DELETE CASCADE, -- predecessor
  target_phase_id INTEGER NOT NULL REFERENCES project_phases (id) ON DELETE CASCADE, -- successor
  CHECK (source_phase_id <> target_phase_id),
  UNIQUE (source_phase_id, target_phase_id)
) STRICT;
CREATE INDEX idx_phase_dependencies_target ON phase_dependencies (target_phase_id);

CREATE TABLE quadrant_slas (
  quadrant            TEXT    PRIMARY KEY CHECK (quadrant IN ('do', 'schedule', 'delegate', 'eliminate')),
  target_working_days INTEGER NOT NULL CHECK (target_working_days > 0),
  updated_by          INTEGER REFERENCES users (id) ON DELETE SET NULL,
  updated_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX idx_quadrant_slas_updated_by ON quadrant_slas (updated_by);
INSERT INTO quadrant_slas (quadrant, target_working_days) VALUES
  ('do', 1), ('delegate', 3), ('schedule', 10), ('eliminate', 20);

-- One General phase per existing project. It starts on the project start date, or on the
-- earliest existing task start if that is earlier, so every converted task starts inside it.
INSERT INTO project_phases (project_id, name, order_index, start_date, end_date)
SELECT p.id, 'General', 0,
       MIN(p.start_date, COALESCE((SELECT MIN(t.start_date) FROM tasks t WHERE t.project_id = p.id), p.start_date)),
       (SELECT MAX(MAX(COALESCE(t.due_date, t.predicted_end_date), t.start_date))
          FROM tasks t WHERE t.project_id = p.id)
FROM projects p;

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
  eisenhower_quadrant TEXT    NOT NULL DEFAULT 'schedule'
                        CHECK (eisenhower_quadrant IN ('do', 'schedule', 'delegate', 'eliminate')),
  quadrant_set_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  sla_started_at      TEXT,
  sla_days            INTEGER CHECK (sla_days IS NULL OR sla_days > 0), -- SLA length snapshot (working days)
  sla_due_date        TEXT,
  sla_breached_at     TEXT,
  sla_met             INTEGER CHECK (sla_met IS NULL OR sla_met IN (0, 1)),
  completed_at        TEXT,
  created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (due_date >= start_date)
) STRICT;

-- Existing tasks move into their project's General phase, in id order.
INSERT INTO tasks_new (id, project_id, phase_id, order_index, owner_id, title, description, status,
                       start_date, due_date, quadrant_set_at, completed_at, created_at, updated_at)
SELECT t.id, t.project_id,
       (SELECT ph.id FROM project_phases ph WHERE ph.project_id = t.project_id AND ph.name = 'General'),
       (SELECT COUNT(*) FROM tasks o WHERE o.project_id = t.project_id AND o.id < t.id),
       t.owner_id, t.title, t.description, t.status, t.start_date,
       MAX(COALESCE(t.due_date, t.predicted_end_date), t.start_date),
       t.created_at,
       CASE WHEN t.status = 'done' THEN COALESCE(t.actual_end_date, t.updated_at) END,
       t.created_at, t.updated_at
FROM tasks t;

-- Dropping tasks cascades into task_stakeholders (FK enforcement cannot be toggled inside a
-- transaction), so stash those rows and restore them after the rename.
CREATE TEMP TABLE task_stakeholders_stash AS SELECT * FROM task_stakeholders;
DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;
INSERT INTO task_stakeholders SELECT * FROM task_stakeholders_stash;
DROP TABLE task_stakeholders_stash;

CREATE INDEX idx_tasks_project ON tasks (project_id);
CREATE INDEX idx_tasks_phase ON tasks (phase_id, order_index);
CREATE INDEX idx_tasks_owner ON tasks (owner_id);
CREATE INDEX idx_tasks_sla_due_date ON tasks (sla_due_date);
