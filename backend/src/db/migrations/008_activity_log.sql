-- Activity logs (Phase 6.15): the task and project logs are read from audit_log.
--
-- undone_by_batch: set on an action's rows when its batch is undone (the undo's batch id), and
-- cleared again when that undo is undone (redo), so the action reads as live.
-- undoes_batch: set on the rows an undo (or redo) writes, naming the batch it reverted. Those rows
-- are never shown as entries of their own: the undo is shown on the original action instead.
ALTER TABLE audit_log ADD COLUMN undone_by_batch text;
ALTER TABLE audit_log ADD COLUMN undoes_batch text;

-- Finding a log's rows: by the task or project named inside the snapshots.
CREATE INDEX idx_audit_log_task_ref ON audit_log (((COALESCE(new_values, old_values) ->> 'task_id')::int))
  WHERE entity_type IN ('task_subscriber', 'attachment');
CREATE INDEX idx_audit_log_old_parent ON audit_log (((old_values ->> 'parent_id')::int)) WHERE entity_type = 'task';
CREATE INDEX idx_audit_log_new_parent ON audit_log (((new_values ->> 'parent_id')::int)) WHERE entity_type = 'task';
CREATE INDEX idx_audit_log_old_project ON audit_log (((old_values ->> 'project_id')::int));
CREATE INDEX idx_audit_log_new_project ON audit_log (((new_values ->> 'project_id')::int));
