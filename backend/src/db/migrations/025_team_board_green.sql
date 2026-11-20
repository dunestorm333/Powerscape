-- The Team board's default colour is green, so it stands apart from the indigo accent. Workspaces
-- still on the old default move to green; a colour an admin picked is kept.

ALTER TABLE workspaces ALTER COLUMN team_board_color SET DEFAULT '#10b981';

UPDATE workspaces SET team_board_color = '#10b981' WHERE lower(team_board_color) = '#6366f1';
