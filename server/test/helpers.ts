import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { createApp } from "../src/app.js";
import { migrate, openDatabase } from "../src/db.js";

export const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../migrations",
);

export function setupDb() {
  const db = openDatabase(":memory:");
  migrate(db, migrationsDir);
  return db;
}

/** App with an in-memory DB and a controllable clock. */
export function setupApp(startAt = "2026-12-01T08:00:00.000Z") {
  const db = setupDb();
  const clock = { now: Date.parse(startAt) };
  const app = createApp({ db, now: () => clock.now });
  const http = request(app);
  return {
    db,
    http,
    clock,
    setNow: (iso: string) => {
      clock.now = Date.parse(iso);
    },
    async ticket(key = "REQ-123", extra: Record<string, unknown> = {}) {
      const res = await http
        .post("/api/tickets")
        .send({
          key,
          title: `Ticket ${key}`,
          notionUrl: `https://www.notion.so/acme/Ticket-${key}-0123456789abcdef0123456789abcdef`,
          ...extra,
        })
        .expect(201);
      return res.body as { id: number; key: string };
    },
    async entry(ticketId: number, startAt: string, endAt: string, extra: Record<string, unknown> = {}) {
      const res = await http
        .post("/api/entries")
        .send({ ticketId, startAt, endAt, ...extra })
        .expect(201);
      return res.body as { id: number };
    },
  };
}
