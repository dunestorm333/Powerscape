-- The sub-tasks made from a description's checkbox lines, in line order (the Nth entry is the Nth checkbox).
ALTER TABLE tasks ADD COLUMN checkbox_subtask_ids integer[] NOT NULL DEFAULT '{}';
