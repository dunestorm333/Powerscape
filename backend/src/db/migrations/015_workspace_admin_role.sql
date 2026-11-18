-- The system role "admin" becomes "global_admin", and "workspace_admin" is new. Replaces the
-- role CHECKs on users and invitations and rewrites existing rows; on a fresh install it only
-- installs the new constraints.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_system_role_check;
ALTER TABLE invitations DROP CONSTRAINT IF EXISTS invitations_system_role_check;
UPDATE users SET system_role = 'global_admin' WHERE system_role = 'admin';
UPDATE invitations SET system_role = 'global_admin' WHERE system_role = 'admin';
ALTER TABLE users ADD CONSTRAINT users_system_role_check
  CHECK (system_role IN ('global_admin', 'workspace_admin', 'member'));
ALTER TABLE invitations ADD CONSTRAINT invitations_system_role_check
  CHECK (system_role IN ('global_admin', 'workspace_admin', 'member'));
