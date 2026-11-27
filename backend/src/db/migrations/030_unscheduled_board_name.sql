-- The shared board each workspace has is now called Unscheduled. Its hidden project keeps the
-- old name only where nobody renamed it.

UPDATE projects SET name = 'Unscheduled' WHERE is_team_board AND name = 'Team board';
