-- Linked sub-tasks are rebuilt as links between two ordinary tasks. The old pairing (a shared
-- linked_id, one card for two tasks) is dropped: every existing pair is unlinked into two
-- independent tasks, each keeping its own copy of the sub-tasks and their statuses.
UPDATE tasks SET twin_id = NULL WHERE twin_id IS NOT NULL;
DROP INDEX IF EXISTS idx_tasks_linked;
ALTER TABLE tasks DROP COLUMN linked_id;

-- The task this one shares its sub-task list with (set on both tasks of a link; service layer
-- keeps the pair symmetric and on one board). twin_id on a sub-task points at its mirror in the
-- partner's list.
ALTER TABLE tasks ADD COLUMN linked_with_id integer;
CREATE INDEX idx_tasks_linked_with ON tasks (linked_with_id) WHERE linked_with_id IS NOT NULL;
