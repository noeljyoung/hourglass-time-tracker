import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { backupDatabase } from "../src/backup.js";
import { migrate, openDatabase } from "../src/db.js";
import { migrationsDir } from "./helpers.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tempDir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "hourglass-backup-"));
  dirs.push(d);
  return d;
}

describe("backupDatabase", () => {
  it("copies a live WAL database and prunes old backups", async () => {
    const dir = tempDir();
    const dbPath = path.join(dir, "hourglass.db");
    const db = openDatabase(dbPath);
    migrate(db, migrationsDir);
    db.prepare(
      "INSERT INTO tickets (key, title, notion_url, notion_page_id) VALUES ('REQ-1','t','u','p')",
    ).run();
    // Keep the source open (as the server would) while backing up.

    const backupDir = path.join(dir, "backups");
    const times = ["2026-12-01T10:00:00Z", "2026-12-02T10:00:00Z", "2026-12-03T10:00:00Z"];
    const results = [];
    for (const t of times) results.push(await backupDatabase(dbPath, backupDir, 2, new Date(t)));
    db.close();

    expect(path.basename(results[2]!.file)).toBe("hourglass-20261203T100000Z.db");
    expect(results[2]!.pruned).toEqual(["hourglass-20261201T100000Z.db"]);
    expect(fs.readdirSync(backupDir).sort()).toEqual([
      "hourglass-20261202T100000Z.db",
      "hourglass-20261203T100000Z.db",
    ]);

    const copy = new Database(results[2]!.file, { readonly: true });
    expect(copy.prepare("SELECT key FROM tickets").pluck().all()).toEqual(["REQ-1"]);
    copy.close();
  });

  it("fails clearly when the database is missing", async () => {
    const dir = tempDir();
    await expect(backupDatabase(path.join(dir, "nope.db"), dir, 5)).rejects.toThrow(/not found/);
  });
});
