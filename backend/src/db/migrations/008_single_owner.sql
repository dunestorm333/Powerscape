-- A project has exactly one owner: projects.owner_id. The per-member owner flag added in 006
-- goes; "is the owner" is now derived from projects.owner_id. Co-owners keep their admin role.
ALTER TABLE project_members DROP COLUMN is_owner;
