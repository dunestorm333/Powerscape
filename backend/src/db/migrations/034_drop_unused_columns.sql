-- Nothing reads when a member joined a workspace, so the column goes.

ALTER TABLE workspace_members DROP COLUMN IF EXISTS added_at;
