-- Lets the Global Admin permanently delete a deactivated account. What the person did stays: the
-- activity log keeps its entries with no author (shown as "Former member"), as comments already
-- do. Their project memberships and subscriptions go with them, and tasks they owned become
-- unassigned. Projects they owned are handed to the deleting admin before the delete, so the
-- project owner keeps its RESTRICT.

ALTER TABLE audit_log ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS audit_log_user_id_fkey;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL;

ALTER TABLE project_members DROP CONSTRAINT IF EXISTS project_members_user_id_fkey;
ALTER TABLE project_members ADD CONSTRAINT project_members_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE subscribers DROP CONSTRAINT IF EXISTS subscribers_user_id_fkey;
ALTER TABLE subscribers ADD CONSTRAINT subscribers_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE task_subscribers DROP CONSTRAINT IF EXISTS task_subscribers_user_id_fkey;
ALTER TABLE task_subscribers ADD CONSTRAINT task_subscribers_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_owner_id_fkey;
ALTER TABLE tasks ADD CONSTRAINT tasks_owner_id_fkey
  FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE SET NULL;
