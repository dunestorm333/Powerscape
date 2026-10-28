-- SLA job bookkeeping (spec §2.6): when the job first found the task at risk, so the at-risk
-- notification is sent once per SLA clock (sla_breached_at plays the same role for breaches).
-- Both are cleared whenever the clock restarts.
ALTER TABLE tasks ADD COLUMN sla_at_risk_at TEXT;

-- The notifications list pages newest first per recipient.
CREATE INDEX idx_notifications_user_id ON notifications (user_id, id);
