-- Personal settings (the Profile page): whether the user has opted in to experimental features,
-- ones not yet ready for release. Off by default, so everyone sees only the released app.
ALTER TABLE users ADD COLUMN experimental_features boolean NOT NULL DEFAULT false;
