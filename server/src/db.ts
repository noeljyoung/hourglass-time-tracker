import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export type DB = Database.Database;

export function openDatabase(file: string): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  return db;
}

/**
 * Applies every `NNN_name.sql` file in `dir` that has not run yet, in order,
 * each inside its own transaction. Returns the names that were applied.
 */
export function migrate(db: DB, dir: string): string[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name       TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`);

  const done = new Set(
    db.prepare("SELECT name FROM schema_migrations").pluck().all() as string[],
  );
  const files = fs
    .readdirSync(dir)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();

  const applied: string[] = [];
  const record = db.prepare("INSERT INTO schema_migrations (name) VALUES (?)");
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    // Foreign keys are off while a migration runs so it can rebuild a table
    // (SQLite's documented procedure); violations are checked before commit.
    // The pragma has no effect inside a transaction, so set it outside.
    const fkWasOn = db.pragma("foreign_keys", { simple: true }) === 1;
    db.pragma("foreign_keys = OFF");
    try {
      db.transaction(() => {
        db.exec(sql);
        const bad = db.pragma("foreign_key_check") as unknown[];
        if (bad.length) throw new Error(`${file}: ${bad.length} foreign key violation(s)`);
        record.run(file);
      })();
    } finally {
      if (fkWasOn) db.pragma("foreign_keys = ON");
    }
    applied.push(file);
  }
  return applied;
}
