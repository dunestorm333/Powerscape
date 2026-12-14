-- The day a project was actually started (moved from Planning to Active), so the roadmap can
-- draw a project that started ahead of schedule from that day. Null until it is started.

ALTER TABLE projects ADD COLUMN IF NOT EXISTS actual_start_date date;
