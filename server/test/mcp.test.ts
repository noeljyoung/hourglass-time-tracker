import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createEntry, markPosted } from "../src/services/entries.js";
import { updateSettings } from "../src/services/settings.js";
import { createTicket } from "../src/services/tickets.js";
import { setupDb } from "./helpers.js";

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

async function setup(nowIso = "2026-12-05T12:00:00Z") {
  const db = setupDb();
  const clock = { now: Date.parse(nowIso) };
  const app = createApp({ db, now: () => clock.now });
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  const url = new URL(`http://127.0.0.1:${port}/mcp`);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(url));

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { type: string; text: string }[];
    };
    const text = res.content[0]!.text;
    return { isError: !!res.isError, text, data: res.isError ? null : JSON.parse(text) };
  };
  return { db, clock, client, call, url };
}

describe("MCP server", () => {
  it("lists the tools and serves instructions", async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "aggregate",
      "list_entries",
      "list_tickets",
      "mark_posted",
      "start_timer",
      "stop_timer",
    ]);
    expect(client.getInstructions()).toMatch(/mark_posted/);
    expect(client.getInstructions()).toMatch(/local dates in Europe\/Madrid/);
  });

  it("sends the posting instructions saved in Settings", async () => {
    const { db, url } = await setup();
    updateSettings(db, { postingInstructions: "Post to the Team Worklogs database." });
    // Instructions are read per connection, so a new client sees the change.
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(url));
    expect(client.getInstructions()).toMatch(/Post to the Team Worklogs database\./);
    expect(client.getInstructions()).not.toMatch(/Find the user's worklog database/);
  });

  it("runs the posting flow: aggregate → mark_posted → nothing left", async () => {
    const { db, call } = await setup();
    const t = createTicket(db, {
      key: "REQ-123",
      title: "Sweep slow queries",
      notionUrl: "https://www.notion.so/acme/Sweep-0123456789abcdef0123456789abcdef",
      defaultBillingType: "Development",
      defaultProject: "Performance",
    });
    const now = Date.parse("2026-12-05T12:00:00Z");
    const e1 = createEntry(db, { ticketId: t.id, startAt: "2026-12-01T08:00:00Z", endAt: "2026-12-01T10:00:00Z", note: "Profiled" }, now);
    const e2 = createEntry(db, { ticketId: t.id, startAt: "2026-12-01T11:00:00Z", endAt: "2026-12-01T12:43:00Z" }, now);

    const tickets = await call("list_tickets");
    expect(tickets.data).toEqual([
      {
        key: "REQ-123",
        title: "Sweep slow queries",
        notion_url: "https://www.notion.so/acme/Sweep-0123456789abcdef0123456789abcdef",
        notion_page_id: "01234567-89ab-cdef-0123-456789abcdef",
        default_billing_type: "Development",
        default_project: "Performance",
        archived: false,
      },
    ]);

    const agg = await call("aggregate", { from: "2026-12-01", to: "2026-12-07", unposted_only: true });
    expect(agg.data.items).toEqual([
      {
        date: "2026-12-01",
        ticket: {
          key: "REQ-123",
          title: "Sweep slow queries",
          notion_url: "https://www.notion.so/acme/Sweep-0123456789abcdef0123456789abcdef",
          notion_page_id: "01234567-89ab-cdef-0123-456789abcdef",
        },
        raw_minutes: 223,
        hours: 3.75,
        billing_type: "Development",
        project: "Performance",
        notes: ["Profiled"],
        entry_ids: [e1.id, e2.id],
      },
    ]);
    expect(agg.data.total_hours).toBe(3.75);

    const marked = await call("mark_posted", {
      entry_ids: agg.data.items[0].entry_ids,
      notion_worklog_url: "https://www.notion.so/acme/worklog-1",
    });
    expect(marked.data.map((e: { notion_worklog_url: string }) => e.notion_worklog_url)).toEqual([
      "https://www.notion.so/acme/worklog-1",
      "https://www.notion.so/acme/worklog-1",
    ]);

    const again = await call("aggregate", { from: "2026-12-01", to: "2026-12-07", unposted_only: true });
    expect(again.data.items).toEqual([]);

    const entries = await call("list_entries", { from: "2026-12-01", to: "2026-12-01", posted: true });
    expect(entries.data).toHaveLength(2);
    expect(entries.data[0]).toMatchObject({
      ticket_key: "REQ-123",
      local_date: "2026-12-01",
      duration_minutes: 120,
      running: false,
      billing_type: "Development",
    });
  });

  it("starts and stops the timer by ticket key", async () => {
    const { db, clock, call } = await setup("2026-12-05T09:00:00Z");
    createTicket(db, { key: "OPS-7", title: "Certs", notionUrl: "0123456789abcdef0123456789abcdef" });

    const started = await call("start_timer", { ticket_key: "ops-7" });
    expect(started.data.running).toMatchObject({ ticket_key: "OPS-7", running: true });
    expect(started.data.stopped).toBeNull();

    clock.now = Date.parse("2026-12-05T09:45:00Z");
    const stopped = await call("stop_timer");
    expect(stopped.data.stopped).toMatchObject({ ticket_key: "OPS-7", duration_minutes: 45, running: false });
    expect((await call("stop_timer")).data).toEqual({ stopped: null });
  });

  it("returns readable tool errors", async () => {
    const { db, call } = await setup();
    const t = createTicket(db, { key: "REQ-1", title: "x", notionUrl: "0123456789abcdef0123456789abcdef" });
    const e = createEntry(db, { ticketId: t.id, startAt: "2026-12-01T08:00:00Z", endAt: "2026-12-01T09:00:00Z" }, Date.now());
    markPosted(db, [e.id], true, null, Date.now());

    expect(await call("start_timer", { ticket_key: "NOPE-1" })).toMatchObject({
      isError: true,
      text: "Unknown ticket NOPE-1",
    });
    expect((await call("aggregate", {})).isError).toBe(true);
    expect((await call("list_entries", { from: "2026-12-02", to: "2026-12-01" })).isError).toBe(true);
    expect((await call("mark_posted", { entry_ids: [999], notion_worklog_url: "https://x.test/a" })).text).toMatch(
      /not found/,
    );
    // Schema validation errors come back as tool errors too.
    expect((await call("list_entries", { from: "yesterday", to: "2026-12-01" })).isError).toBe(true);
  });
});

describe("host header protection", () => {
  // fetch() does not let callers set Host, so use node:http.
  const statusWithHost = (url: URL, path: string, host: string, method = "GET") =>
    new Promise<number>((resolve, reject) => {
      const req = http.request(
        { hostname: url.hostname, port: url.port, path, method, headers: { Host: host, "Content-Type": "application/json" } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on("error", reject);
      req.end(method === "POST" ? "{}" : undefined);
    });

  it("rejects non-local Host headers on /mcp and /api", async () => {
    const { url } = await setup();
    expect(await statusWithHost(url, "/api/health", "evil.example")).toBe(403);
    expect(await statusWithHost(url, "/mcp", "evil.example:4500", "POST")).toBe(403);
    expect(await statusWithHost(url, "/api/health", `localhost:${url.port}`)).toBe(200);
    expect(await statusWithHost(url, "/api/health", `127.0.0.1:${url.port}`)).toBe(200);
  });

  it("rejects GET /mcp", async () => {
    const { url } = await setup();
    expect((await fetch(url)).status).toBe(405);
  });
});
