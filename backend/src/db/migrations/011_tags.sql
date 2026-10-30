-- Phase 4: coloured tags. Tags are workspace-wide; a task (roadmap or personal) has any number.
CREATE TABLE tags (
  id         INTEGER PRIMARY KEY,
  name       TEXT    NOT NULL COLLATE NOCASE UNIQUE,
  color      TEXT    NOT NULL CHECK (color GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'),
  created_by INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE task_tags (
  task_id INTEGER NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  tag_id  INTEGER NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, tag_id)
) STRICT;
CREATE INDEX idx_task_tags_tag ON task_tags (tag_id);

CREATE TABLE personal_task_tags (
  personal_task_id INTEGER NOT NULL REFERENCES personal_tasks (id) ON DELETE CASCADE,
  tag_id           INTEGER NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  PRIMARY KEY (personal_task_id, tag_id)
) STRICT;
CREATE INDEX idx_personal_task_tags_tag ON personal_task_tags (tag_id);
