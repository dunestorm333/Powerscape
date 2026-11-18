-- Databases that ran 001 and 012 before the email notifications switch moved from each user to the
-- workspace still have users.email_notifications and lack workspace_settings.email_notifications,
-- which every schedule query reads. Brings them in line with a fresh install; a no-op there.
ALTER TABLE workspace_settings ADD COLUMN IF NOT EXISTS email_notifications boolean NOT NULL DEFAULT true;
ALTER TABLE users DROP COLUMN IF EXISTS email_notifications;
