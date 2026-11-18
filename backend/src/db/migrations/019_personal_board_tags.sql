-- My board uses its owner's personal tags, but tasks that were on My board before workspaces
-- existed still carry the shared tags moved into "Default". Those tags are refused on a My board
-- task, so any tag change on one failed. Replace each with the owner's personal tag of the same
-- name (names are citext, so matched regardless of case), created with the same colour when
-- missing. A no-op when no My board task has a workspace tag, as on a fresh install.

INSERT INTO tags (name, color, owner_user_id, created_by)
SELECT DISTINCT ON (p.personal_owner_id, g.name) g.name, g.color, p.personal_owner_id, p.personal_owner_id
FROM task_tags tt
JOIN tasks t ON t.id = tt.task_id
JOIN projects p ON p.id = t.project_id
JOIN tags g ON g.id = tt.tag_id
WHERE p.personal_owner_id IS NOT NULL AND g.workspace_id IS NOT NULL
ORDER BY p.personal_owner_id, g.name, g.id
ON CONFLICT DO NOTHING;

INSERT INTO task_tags (task_id, tag_id)
SELECT tt.task_id, pt.id
FROM task_tags tt
JOIN tasks t ON t.id = tt.task_id
JOIN projects p ON p.id = t.project_id
JOIN tags g ON g.id = tt.tag_id
JOIN tags pt ON pt.owner_user_id = p.personal_owner_id AND pt.name = g.name
WHERE p.personal_owner_id IS NOT NULL AND g.workspace_id IS NOT NULL
ON CONFLICT DO NOTHING;

DELETE FROM task_tags tt
USING tasks t, projects p, tags g
WHERE t.id = tt.task_id AND p.id = t.project_id AND g.id = tt.tag_id
  AND p.personal_owner_id IS NOT NULL AND g.workspace_id IS NOT NULL;
