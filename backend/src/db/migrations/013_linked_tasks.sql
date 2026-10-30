-- Linked duplicates (Phase 4, revision 3): cards of a group share their sub-tasks and tags.
-- `holder_task_id` is the member whose id the shared sub-task rows keep as parent_id, so each
-- sub-task row exists once. There are deliberately no foreign keys: the service layer keeps
-- groups at two or more members and dissolves them otherwise, and audited undo restores rows in
-- any order.
CREATE TABLE task_link_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  holder_task_id INTEGER NOT NULL
);
ALTER TABLE tasks ADD COLUMN link_group_id INTEGER;
CREATE INDEX idx_tasks_link_group ON tasks (link_group_id) WHERE link_group_id IS NOT NULL;
