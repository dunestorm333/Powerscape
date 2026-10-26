-- Powerscape initial schema. See docs/PROJECT_PLAN.md §4.
-- Dates are ISO "YYYY-MM-DD" text; timestamps are ISO-8601 UTC text.

CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  display_name  TEXT    NOT NULL,
  password_hash TEXT,
  system_role   TEXT    NOT NULL DEFAULT 'member' CHECK (system_role IN ('admin', 'member')),
  is_active     INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  avatar_url    TEXT,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE user_identities (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider   TEXT    NOT NULL CHECK (provider IN ('entra')),
  tenant_id  TEXT    NOT NULL,
  subject_id TEXT    NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (provider, tenant_id, subject_id)
) STRICT;
CREATE INDEX idx_user_identities_user ON user_identities (user_id);

CREATE TABLE sessions (
  id           TEXT    PRIMARY KEY, -- SHA-256 of the cookie token
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at   TEXT    NOT NULL,
  last_seen_at TEXT    NOT NULL,
  expires_at   TEXT    NOT NULL
) STRICT;
CREATE INDEX idx_sessions_user ON sessions (user_id);
CREATE INDEX idx_sessions_expires ON sessions (expires_at);

CREATE TABLE invitations (
  id          INTEGER PRIMARY KEY,
  email       TEXT    NOT NULL COLLATE NOCASE,
  token_hash  TEXT    NOT NULL UNIQUE,
  invited_by  INTEGER REFERENCES users (id) ON DELETE SET NULL, -- NULL for the bootstrap invitation
  system_role TEXT    NOT NULL DEFAULT 'member' CHECK (system_role IN ('admin', 'member')),
  expires_at  TEXT    NOT NULL,
  accepted_at TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX idx_invitations_email ON invitations (email);
CREATE INDEX idx_invitations_invited_by ON invitations (invited_by);

CREATE TABLE projects (
  id                 INTEGER PRIMARY KEY,
  owner_id           INTEGER NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  name               TEXT    NOT NULL,
  description        TEXT    NOT NULL DEFAULT '',
  color_tag          TEXT    NOT NULL DEFAULT '#6366f1',
  status             TEXT    NOT NULL DEFAULT 'planning'
                       CHECK (status IN ('planning', 'active', 'on_hold', 'completed', 'archived')),
  start_date         TEXT    NOT NULL,
  predicted_end_date TEXT    NOT NULL,
  actual_end_date    TEXT,
  is_pinned          INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
  created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (predicted_end_date >= start_date)
) STRICT;
CREATE INDEX idx_projects_owner ON projects (owner_id);

CREATE TABLE dependencies (
  id                INTEGER PRIMARY KEY,
  source_project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE, -- predecessor
  target_project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE, -- successor
  dependency_type   TEXT    NOT NULL DEFAULT 'FS' CHECK (dependency_type IN ('FS', 'SS', 'FF')),
  lag_days          INTEGER NOT NULL DEFAULT 0,
  CHECK (source_project_id <> target_project_id),
  UNIQUE (source_project_id, target_project_id)
) STRICT;
CREATE INDEX idx_dependencies_target ON dependencies (target_project_id);

CREATE TABLE tasks (
  id                 INTEGER PRIMARY KEY,
  project_id         INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  owner_id           INTEGER NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  title              TEXT    NOT NULL,
  description        TEXT    NOT NULL DEFAULT '',
  status             TEXT    NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'review', 'done')),
  priority           TEXT    NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  start_date         TEXT    NOT NULL,
  due_date           TEXT,
  estimated_hours    REAL,
  predicted_end_date TEXT    NOT NULL,
  actual_end_date    TEXT,
  created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (predicted_end_date >= start_date)
) STRICT;
CREATE INDEX idx_tasks_project ON tasks (project_id);
CREATE INDEX idx_tasks_owner ON tasks (owner_id);

CREATE TABLE checklist_items (
  id                  INTEGER PRIMARY KEY,
  task_id             INTEGER NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  title               TEXT    NOT NULL,
  completed           INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  eisenhower_quadrant TEXT    NOT NULL DEFAULT 'do' CHECK (eisenhower_quadrant IN ('do', 'schedule', 'delegate', 'eliminate')),
  order_index         INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX idx_checklist_items_task ON checklist_items (task_id);

CREATE TABLE project_members (
  project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users (id),
  role       TEXT    NOT NULL CHECK (role IN ('viewer', 'editor', 'admin')),
  PRIMARY KEY (project_id, user_id)
) STRICT;
CREATE INDEX idx_project_members_user ON project_members (user_id);

CREATE TABLE stakeholders (
  id               INTEGER PRIMARY KEY,
  project_id       INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  user_id          INTEGER NOT NULL REFERENCES users (id),
  stakeholder_role TEXT    NOT NULL CHECK (stakeholder_role IN ('reviewer', 'approver', 'notify', 'cc')),
  UNIQUE (project_id, user_id)
) STRICT;
CREATE INDEX idx_stakeholders_user ON stakeholders (user_id);

CREATE TABLE task_stakeholders (
  id               INTEGER PRIMARY KEY,
  task_id          INTEGER NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  user_id          INTEGER NOT NULL REFERENCES users (id),
  stakeholder_role TEXT    CHECK (stakeholder_role IN ('reviewer', 'approver', 'notify', 'cc')),
  is_excluded      INTEGER NOT NULL DEFAULT 0 CHECK (is_excluded IN (0, 1)),
  UNIQUE (task_id, user_id),
  CHECK ((is_excluded = 1 AND stakeholder_role IS NULL) OR (is_excluded = 0 AND stakeholder_role IS NOT NULL))
) STRICT;
CREATE INDEX idx_task_stakeholders_user ON task_stakeholders (user_id);

CREATE TABLE notifications (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type        TEXT    NOT NULL,
  entity_type TEXT    NOT NULL,
  entity_id   INTEGER NOT NULL,
  payload     TEXT    NOT NULL DEFAULT '{}', -- JSON
  read_at     TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX idx_notifications_user ON notifications (user_id, read_at);

CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users (id),
  batch_id    TEXT    NOT NULL,
  action      TEXT    NOT NULL,
  entity_type TEXT    NOT NULL,
  entity_id   INTEGER NOT NULL,
  old_values  TEXT, -- JSON
  new_values  TEXT, -- JSON
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX idx_audit_log_batch ON audit_log (batch_id);
CREATE INDEX idx_audit_log_entity ON audit_log (entity_type, entity_id);
CREATE INDEX idx_audit_log_user ON audit_log (user_id);
