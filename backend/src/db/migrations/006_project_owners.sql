-- A project can have several owners (Phase 4 groundwork): any member can be flagged as one.
-- projects.owner_id stays the primary owner (always flagged here); owners are always admins.
ALTER TABLE project_members ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0 CHECK (is_owner IN (0, 1));
UPDATE project_members SET is_owner = 1
 WHERE EXISTS (SELECT 1 FROM projects p WHERE p.id = project_members.project_id AND p.owner_id = project_members.user_id);
