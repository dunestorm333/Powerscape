-- Each user's filter selections, one row per view they've filtered: a project's focus view, a
-- workspace's backlog, Team board or roadmap, or their own My board. Kept on the server so they
-- follow the user from device to device.

CREATE TABLE IF NOT EXISTS user_view_filters (
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  view_key text NOT NULL,
  filters jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, view_key)
);
