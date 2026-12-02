-- The Notion page ID is now optional: a ticket keeps whatever URL it was given,
-- and the ID is filled in only when it can be read from that URL.
-- SQLite cannot drop NOT NULL in place, so rebuild the table. migrate() turns
-- foreign keys off while this runs and checks them before commit.

CREATE TABLE tickets_new (
  id                    INTEGER PRIMARY KEY,
  key                   TEXT NOT NULL UNIQUE,
  title                 TEXT NOT NULL,
  notion_url            TEXT NOT NULL,
  notion_page_id        TEXT,                 -- NULL = no ID in the URL
  default_billing_type  TEXT,
  default_project       TEXT,
  archived              INTEGER NOT NULL DEFAULT 0,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT INTO tickets_new
  SELECT id, key, title, notion_url, notion_page_id, default_billing_type, default_project, archived, created_at
  FROM tickets;

DROP TABLE tickets;
ALTER TABLE tickets_new RENAME TO tickets;
