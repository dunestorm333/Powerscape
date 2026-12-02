-- The shared board each workspace has is called the Team Board again. Its hidden project takes the
-- name back only where nobody renamed it.

UPDATE projects SET name = 'Team Board' WHERE is_team_board AND name IN ('Unscheduled', 'Team board');
