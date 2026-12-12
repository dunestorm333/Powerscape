-- Custom branding, app-wide: a name in place of "Powerscape" and up to two logos (the main one and
-- one for light headers). Each logo is the storage key of a file under STORAGE_DIR/branding; null
-- means the default.

ALTER TABLE workspace_settings ADD COLUMN IF NOT EXISTS app_name text;
ALTER TABLE workspace_settings ADD COLUMN IF NOT EXISTS logo_key text;
ALTER TABLE workspace_settings ADD COLUMN IF NOT EXISTS logo_light_key text;
