import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { migrate, openDatabase } from "../src/db.js";
import { migrationsDir } from "./helpers.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("002_optional_page_id", () => {
  it("keeps existing tickets and entries, and their foreign key", () => {
    // Only 001 first, as on a database created before 002 existed.
    const only001 = fs.mkdtempSync(path.join(os.tmpdir(), "hourglass-mig-"));
    dirs.push(only001);
    fs.copyFileSync(path.join(migrationsDir, "001_init.sql"), path.join(only001, "001_init.sql"));

    const db = openDatabase(":memory:");
    migrate(db, only001);
    db.exec(`INSERT INTO tickets (key, title, notion_url, notion_page_id) VALUES ('A', 'a', 'u', 'p');
      INSERT INTO time_entries (ticket_id, start_at, end_at)
        VALUES (1, '2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z');`);

    expect(migrate(db, migrationsDir)).toContain("002_optional_page_id.sql");
    expect(db.prepare("SELECT key, notion_page_id FROM tickets").all()).toEqual([
      { key: "A", notion_page_id: "p" },
    ]);
    expect(db.prepare("SELECT count(*) FROM time_entries").pluck().get()).toBe(1);
    expect(db.pragma("foreign_key_check")).toEqual([]);

    db.prepare("INSERT INTO tickets (key, title, notion_url) VALUES ('B', 'b', 'u')").run();
    expect(() =>
      db.prepare("INSERT INTO time_entries (ticket_id, start_at, end_at) VALUES (99, 'x', 'y')").run(),
    ).toThrow(/FOREIGN KEY/);
    db.close();
  });
});
