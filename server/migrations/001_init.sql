-- Timestamps are ISO-8601 UTC strings, e.g. 2026-12-01T09:15:00.000Z

CREATE TABLE tickets (
  id                    INTEGER PRIMARY KEY,
  key                   TEXT NOT NULL UNIQUE,
  title                 TEXT NOT NULL,
  notion_url            TEXT NOT NULL,
  notion_page_id        TEXT NOT NULL,
  default_billing_type  TEXT,
  default_project       TEXT,
  archived              INTEGER NOT NULL DEFAULT 0,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE time_entries (
  id                    INTEGER PRIMARY KEY,
  ticket_id             INTEGER NOT NULL REFERENCES tickets(id),
  start_at              TEXT NOT NULL,
  end_at                TEXT,                 -- NULL = running
  note                  TEXT,
  billing_type          TEXT,                 -- NULL = use ticket default
  posted_at             TEXT,                 -- NULL = not in Notion yet
  notion_worklog_url    TEXT,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (end_at IS NULL OR end_at >= start_at)
);

CREATE INDEX time_entries_start ON time_entries(start_at);
CREATE INDEX time_entries_ticket ON time_entries(ticket_id);

-- Only one running timer at a time.
CREATE UNIQUE INDEX one_running ON time_entries((1)) WHERE end_at IS NULL;

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT INTO settings (key, value) VALUES
  ('rounding_minutes', '15'),
  ('billing_type_options', '[]'),
  ('project_options', '[]');
