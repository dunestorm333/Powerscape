-- Sub-tasks, one level deep (Phase 3.8): a task may point at a top-level task of the same phase.
-- The service layer keeps them one level deep and in their parent's phase; deleting a parent
-- deletes its sub-tasks.
ALTER TABLE tasks ADD COLUMN parent_id INTEGER REFERENCES tasks (id) ON DELETE CASCADE;
CREATE INDEX idx_tasks_parent ON tasks (parent_id);
