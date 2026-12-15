-- Linked tasks become groups around one root task instead of symmetric pairs.
--
-- Before: both tasks of a link pointed at each other (linked_with_id), and so did each pair of
-- mirrored sub-tasks (twin_id). After: a member's linked_with_id is its root's id and the root's
-- is null (it is linked while some member points at it); a member's sub-task's twin_id is the
-- root's sub-task it mirrors, and the root's sub-tasks have none.
--
-- The root of an existing pair is the task that started the link: the one whose row was written
-- first in the batch that last linked them. Without that history, the older task (lower id).

CREATE TEMP TABLE link_roots ON COMMIT DROP AS
WITH pairs AS (
  SELECT a.id AS a, b.id AS b
  FROM tasks a
  JOIN tasks b ON a.linked_with_id = b.id AND b.linked_with_id = a.id
  WHERE a.id < b.id
),
last_link AS (
  SELECT p.a, p.b,
    (SELECT max(l.id) FROM audit_log l
      WHERE l.entity_type = 'task' AND l.action = 'task_updated' AND l.entity_id = p.a
        AND (l.old_values ->> 'linked_with_id') IS NULL AND (l.new_values ->> 'linked_with_id')::int = p.b) AS la,
    (SELECT max(l.id) FROM audit_log l
      WHERE l.entity_type = 'task' AND l.action = 'task_updated' AND l.entity_id = p.b
        AND (l.old_values ->> 'linked_with_id') IS NULL AND (l.new_values ->> 'linked_with_id')::int = p.a) AS lb
  FROM pairs p
)
SELECT CASE WHEN la IS NOT NULL AND lb IS NOT NULL AND lb < la THEN b ELSE a END AS root_id
FROM last_link;

-- The root's sub-tasks head their entries; the member's keep pointing at them.
UPDATE tasks s SET twin_id = NULL
FROM link_roots r
WHERE s.parent_id = r.root_id AND s.twin_id IS NOT NULL;

UPDATE tasks t SET linked_with_id = NULL
FROM link_roots r
WHERE t.id = r.root_id;

-- A shared-list entry's mirrors are found by their head.
CREATE INDEX IF NOT EXISTS idx_tasks_twin ON tasks (twin_id) WHERE (twin_id IS NOT NULL);
