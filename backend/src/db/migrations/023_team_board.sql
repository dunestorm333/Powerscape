-- Each workspace can have one Team board: a hidden project that every member of the workspace
-- can edit, with phases as columns like My board. It never shows on the roadmap.

ALTER TABLE projects ADD COLUMN IF NOT EXISTS is_team_board boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_team_board ON projects (workspace_id) WHERE is_team_board;
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_team_board_kind;
ALTER TABLE projects ADD CONSTRAINT projects_team_board_kind
  CHECK (NOT (is_team_board AND (is_backlog OR personal_owner_id IS NOT NULL)));
