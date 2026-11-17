-- Workspace-wide settings (Settings > General): one row, created here.
--
-- working_weekends: weekends count as working days. Durations and shifts count every day, and
-- phases and projects may start or end on a Saturday or Sunday. Off by default, when they start
-- and end on weekdays only (packages/shared/src/calendar.ts, workspaceCalendar).
--
-- email_notifications: the master switch for notification emails. Off, no notification is emailed
-- to anyone until an admin turns it back on; in-app notifications are not affected.
CREATE TABLE workspace_settings (
  id               boolean        PRIMARY KEY DEFAULT true CHECK (id),
  working_weekends boolean        NOT NULL DEFAULT false,
  email_notifications boolean     NOT NULL DEFAULT true,
  updated_at       timestamptz(3) NOT NULL DEFAULT now()
);
INSERT INTO workspace_settings DEFAULT VALUES;
