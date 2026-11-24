-- One task blocking another: the blocked task waits until the blocker is done. Any two tasks can
-- be linked, across projects and boards; each pair once, and never to itself. Deleting either
-- task removes the link.

CREATE TABLE IF NOT EXISTS task_blockers (
  blocker_task_id integer NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  blocked_task_id integer NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_task_id, blocked_task_id),
  CHECK (blocker_task_id <> blocked_task_id)
);
CREATE INDEX IF NOT EXISTS idx_task_blockers_blocked ON task_blockers (blocked_task_id);
