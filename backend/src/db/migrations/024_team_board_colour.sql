-- A workspace's Team board wears a colour its admins choose, and its phases are always
-- unscheduled: they have no dates at all, where they first got My board's placeholder start.

ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS team_board_color text NOT NULL DEFAULT '#6366f1';

UPDATE project_phases SET start_date = NULL
WHERE project_id IN (SELECT id FROM projects WHERE is_team_board) AND start_date IS NOT NULL;
