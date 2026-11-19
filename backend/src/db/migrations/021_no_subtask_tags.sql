-- Tags belong to top-level tasks only: a sub-task is matched through its parent's tags, and the
-- app no longer shows or sets tags on sub-tasks. Remove the tags sub-tasks still carry.

DELETE FROM task_tags tt
USING tasks t
WHERE t.id = tt.task_id AND t.parent_id IS NOT NULL;
