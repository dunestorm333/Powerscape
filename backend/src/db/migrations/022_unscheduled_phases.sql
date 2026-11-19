-- A roadmap phase is created unscheduled, with no start or end date, until a project owner or
-- admin schedules it. An end date still needs a start date.

ALTER TABLE project_phases ALTER COLUMN start_date DROP NOT NULL;
ALTER TABLE project_phases DROP CONSTRAINT IF EXISTS project_phases_end_needs_start;
ALTER TABLE project_phases ADD CONSTRAINT project_phases_end_needs_start
  CHECK (end_date IS NULL OR start_date IS NOT NULL);
