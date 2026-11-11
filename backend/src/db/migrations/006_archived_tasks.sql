-- Archived tasks leave their board but keep everything (tags, owner, sub-tasks, attachments).
-- Sub-tasks of an archived task carry the same timestamp. The Archived page lists and restores
-- them, or deletes them for good.
ALTER TABLE tasks ADD COLUMN archived_at timestamptz(3);
CREATE INDEX idx_tasks_archived ON tasks (project_id) WHERE archived_at IS NOT NULL;
