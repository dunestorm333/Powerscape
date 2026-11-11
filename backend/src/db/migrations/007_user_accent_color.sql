-- Personal settings (the Profile page): each user's profile accent colour tints their avatar.
-- The default is the app's indigo, so accounts created before the page keep the look they have.
ALTER TABLE users ADD COLUMN accent_color text NOT NULL DEFAULT '#6366f1' CHECK (accent_color ~ '^#[0-9a-fA-F]{6}$');
