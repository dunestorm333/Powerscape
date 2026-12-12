
-- Lets a user switch their background off without removing the image (the Profile page's
-- "Show background"). On by default; uploading a new image switches it back on.

ALTER TABLE users ADD COLUMN IF NOT EXISTS background_enabled boolean NOT NULL DEFAULT true;
