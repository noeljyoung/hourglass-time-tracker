import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { migrate } from "../src/db.js";
import { migrationsDir, setupDb } from "./helpers.js";

describe("migrations", () => {
  it("are idempotent", () => {
    const db = setupDb();
    expect(migrate(db, migrationsDir)).toEqual([]);
  });

  it("seed default settings", () => {
    const db = setupDb();
    const v = db.prepare("SELECT value FROM settings WHERE key = 'rounding_minutes'").pluck().get();
    expect(v).toBe("15");
  });

  it("allow only one running entry", () => {
    const db = setupDb();
    db.prepare(
      "INSERT INTO tickets (key, title, notion_url, notion_page_id) VALUES ('REQ-1','t','u','p')",
    ).run();
    const insert = db.prepare("INSERT INTO time_entries (ticket_id, start_at) VALUES (1, ?)");
    insert.run("2026-12-01T09:00:00.000Z");
    expect(() => insert.run("2026-12-01T10:00:00.000Z")).toThrow(/UNIQUE/);
    db.prepare(
      "INSERT INTO time_entries (ticket_id, start_at, end_at) VALUES (1, ?, ?)",
    ).run("2026-12-01T08:00:00.000Z", "2026-12-01T08:30:00.000Z");
  });
});

describe("GET /api/health", () => {
  it("returns ok", async () => {
    const app = createApp({ db: setupDb() });
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, migrations: 3 });
  });

  it("returns JSON 404 for unknown API routes", async () => {
    const app = createApp({ db: setupDb() });
    const res = await request(app).get("/api/nope");
    expect(res.status).toBe(404);
  });
});
