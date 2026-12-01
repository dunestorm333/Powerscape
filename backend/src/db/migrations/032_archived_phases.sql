-- Archived phases leave every view with all their tasks but keep everything (dates, order slot,
-- links, tasks with their status, owner, tags and sub-tasks). The tasks archived along with a
-- phase carry the phase's exact timestamp, so restoring the phase brings back those tasks and
-- not the ones archived on their own before. The Archived page lists and restores them.
ALTER TABLE project_phases ADD COLUMN IF NOT EXISTS archived_at timestamptz(3);
CREATE INDEX IF NOT EXISTS idx_project_phases_archived ON project_phases (project_id) WHERE archived_at IS NOT NULL;
