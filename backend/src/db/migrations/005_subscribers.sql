-- Rename "stakeholders" to "subscribers" (Phase 3.5). Data, constraints and indexes are kept:
-- RENAME updates foreign keys and CHECK constraints that refer to the renamed column. Existing
-- audit_log rows keep their old stakeholder action/entity types and stay undoable (see
-- subscriberService).
ALTER TABLE stakeholders RENAME TO subscribers;
ALTER TABLE subscribers RENAME COLUMN stakeholder_role TO subscriber_role;
DROP INDEX idx_stakeholders_user;
CREATE INDEX idx_subscribers_user ON subscribers (user_id);

ALTER TABLE task_stakeholders RENAME TO task_subscribers;
ALTER TABLE task_subscribers RENAME COLUMN stakeholder_role TO subscriber_role;
DROP INDEX idx_task_stakeholders_user;
CREATE INDEX idx_task_subscribers_user ON task_subscribers (user_id);
