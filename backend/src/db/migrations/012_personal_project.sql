-- Phase 4 (revision 2): the personal board is a real, hidden project per user, so personal tasks
-- are ordinary tasks. `personal_owner_id` marks it and ties it to its only user. The project is
-- never on the roadmap; its dates are generous so they never constrain anything.
ALTER TABLE projects ADD COLUMN personal_owner_id INTEGER REFERENCES users (id) ON DELETE CASCADE;
CREATE UNIQUE INDEX idx_projects_personal_owner ON projects (personal_owner_id) WHERE personal_owner_id IS NOT NULL;

-- One personal project with a General phase for every user that has personal tasks.
INSERT INTO projects (owner_id, name, description, color_tag, status, start_date, predicted_end_date, personal_owner_id)
SELECT u.owner_id, 'My board', '', '#6366f1', 'active', '2000-01-01', '2099-12-31', u.owner_id
FROM (SELECT DISTINCT owner_id FROM personal_tasks) u;

INSERT INTO project_phases (project_id, name, order_index, start_date)
SELECT p.id, 'General', 0, '2000-01-01' FROM projects p WHERE p.personal_owner_id IS NOT NULL;

-- Old id -> new task id, assigned above the current maximum in old-id order.
CREATE TEMP TABLE personal_task_map AS
SELECT pt.id AS old_id,
       (SELECT COALESCE(MAX(id), 0) FROM tasks) + ROW_NUMBER() OVER (ORDER BY pt.id) AS new_id
FROM personal_tasks pt;

-- Undated tasks start and end today; dated ones start on their due date.
INSERT INTO tasks (id, project_id, phase_id, order_index, owner_id, title, description, status,
                   start_date, due_date, eisenhower_quadrant, quadrant_set_at, completed_at, created_at, updated_at)
SELECT m.new_id, p.id, ph.id,
       -- Position in the owner's list: status columns first (todo .. done), then the old order.
       ROW_NUMBER() OVER (PARTITION BY pt.owner_id
                          ORDER BY CASE pt.status WHEN 'todo' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'review' THEN 2 ELSE 3 END,
                                   pt.order_index, pt.id) - 1,
       pt.owner_id, pt.title, pt.description, pt.status,
       COALESCE(pt.due_date, date('now')), COALESCE(pt.due_date, date('now')),
       'backlog', pt.created_at, pt.completed_at, pt.created_at, pt.updated_at
FROM personal_tasks pt
JOIN personal_task_map m ON m.old_id = pt.id
JOIN projects p ON p.personal_owner_id = pt.owner_id
JOIN project_phases ph ON ph.project_id = p.id;

INSERT INTO task_tags (task_id, tag_id)
SELECT m.new_id, ptt.tag_id FROM personal_task_tags ptt JOIN personal_task_map m ON m.old_id = ptt.personal_task_id;

-- Derive each phase's start and end from its tasks, like the service layer does.
UPDATE project_phases
SET start_date = COALESCE((SELECT MIN(t.start_date) FROM tasks t WHERE t.phase_id = project_phases.id), start_date),
    end_date   = (SELECT MAX(t.due_date) FROM tasks t WHERE t.phase_id = project_phases.id)
WHERE project_id IN (SELECT id FROM projects WHERE personal_owner_id IS NOT NULL);

DROP TABLE personal_task_map;
DROP TABLE personal_task_tags;
DROP TABLE personal_tasks;
