-- Checkbox lines no longer become sub-tasks, so the link column that tracked them goes.
ALTER TABLE tasks DROP COLUMN IF EXISTS checkbox_subtask_ids;
