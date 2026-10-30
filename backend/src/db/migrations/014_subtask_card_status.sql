-- Linked duplicates, revision 4: the sub-task list is shared but each linked card keeps its own
-- status for a shared sub-task. The sub-task row's own status/completed_at is the holder's; this
-- table holds one row per NON-holder member card and shared sub-task. No foreign keys, like 013:
-- the service layer keeps it in step with the groups and audited undo restores rows in any order.
CREATE TABLE subtask_card_status (
  card_id INTEGER NOT NULL,
  subtask_id INTEGER NOT NULL,
  status TEXT NOT NULL,
  completed_at TEXT,
  PRIMARY KEY (card_id, subtask_id)
);
CREATE INDEX idx_subtask_card_status_subtask ON subtask_card_status (subtask_id);

-- Existing links: every non-holder member starts with the sub-task's current status.
INSERT INTO subtask_card_status (card_id, subtask_id, status, completed_at)
SELECT m.id, s.id, s.status, s.completed_at
FROM task_link_groups g
JOIN tasks s ON s.parent_id = g.holder_task_id
JOIN tasks m ON m.link_group_id = g.id AND m.id <> g.holder_task_id;
