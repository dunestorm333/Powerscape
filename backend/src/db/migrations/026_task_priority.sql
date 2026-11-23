-- Top-level tasks may carry a priority: Low, Medium or High. Null is no priority, which every
-- existing task starts with; sub-tasks never have one.

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS priority text CHECK (priority IN ('low', 'medium', 'high'));
