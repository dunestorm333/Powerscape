-- Phase 4.10: the stacked card is renamed "linked sub-tasks". Naming only, no change to the data:
-- tasks.stack_id becomes tasks.linked_id (the id shared by the two tasks of the card) and its
-- index follows. Audit snapshots (used by undo and redo) name the column, so their JSON keys are
-- rewritten too. No audit action or notification type was ever specific to stacking (a stack is
-- recorded as task_created/task_updated rows), so there are no stored action values to convert;
-- entries already recorded keep their text.

ALTER TABLE tasks RENAME COLUMN stack_id TO linked_id;

DROP INDEX idx_tasks_stack;
CREATE INDEX idx_tasks_linked ON tasks (linked_id) WHERE linked_id IS NOT NULL;

UPDATE audit_log SET old_values = REPLACE(old_values, '"stack_id":', '"linked_id":') WHERE old_values LIKE '%"stack_id":%';
UPDATE audit_log SET new_values = REPLACE(new_values, '"stack_id":', '"linked_id":') WHERE new_values LIKE '%"stack_id":%';
