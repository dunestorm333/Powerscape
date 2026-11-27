-- A phase blocking a task: the task waits until every task in the phase is done (an empty phase
-- never holds it up). Any phase the user can see can block any task they can edit, across projects
-- and boards; each pair once. Deleting the phase or the task removes the link.

CREATE TABLE IF NOT EXISTS task_phase_blockers (
  task_id integer NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  phase_id integer NOT NULL REFERENCES project_phases(id) ON DELETE CASCADE,
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, phase_id)
);
CREATE INDEX IF NOT EXISTS idx_task_phase_blockers_phase ON task_phase_blockers (phase_id);
