
-- Custom board backgrounds, per user: the storage key of an image under STORAGE_DIR/backgrounds,
-- shown behind every board view the user opens. Null means no background.

ALTER TABLE users ADD COLUMN IF NOT EXISTS background_key text;
