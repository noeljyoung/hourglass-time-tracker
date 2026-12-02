import type { Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import type { DB } from "./db.js";
import { badRequest, HttpError } from "./errors.js";
import { aggregate, type AggregateItem } from "./services/aggregate.js";
import {
  listEntries,
  markPosted,
  startTimer,
  stopTimer,
  type Entry,
} from "./services/entries.js";
import { findTicketByKey, listTickets, type Ticket } from "./services/tickets.js";
import { getSettings } from "./services/settings.js";
import { localDate, TIME_ZONE } from "./time.js";

/** Server instructions: how Hourglass works, then the user's Notion posting flow from Settings. */
function instructions(db: DB): string {
  return `Hourglass is a local time tracker. Times are stored in UTC; dates are local dates in ${TIME_ZONE} (YYYY-MM-DD).
Raw entries are never rounded; only aggregate items are. Running timers are left out of aggregation.

${getSettings(db).postingInstructions}`;
}

// ---- snake_case views for MCP clients ----

const ticketView = (t: Ticket) => ({
  key: t.key,
  title: t.title,
  notion_url: t.notionUrl,
  notion_page_id: t.notionPageId,
  default_billing_type: t.defaultBillingType,
  default_project: t.defaultProject,
  archived: t.archived,
});

const entryView = (e: Entry, now: number) => {
  const start = Date.parse(e.startAt);
  const end = e.endAt ? Date.parse(e.endAt) : now;
  return {
    id: e.id,
    ticket_key: e.ticket.key,
    ticket_title: e.ticket.title,
    local_date: localDate(start),
    start_at: e.startAt,
    end_at: e.endAt,
    running: e.endAt === null,
    duration_minutes: Math.round((end - start) / 60_000),
    note: e.note,
    billing_type: e.effectiveBillingType,
    posted_at: e.postedAt,
    notion_worklog_url: e.notionWorklogUrl,
  };
};

const itemView = (i: AggregateItem) => ({
  date: i.date,
  ticket: {
    key: i.ticket.key,
    title: i.ticket.title,
    notion_url: i.ticket.notionUrl,
    notion_page_id: i.ticket.notionPageId,
  },
  raw_minutes: i.rawMinutes,
  hours: i.hours,
  billing_type: i.billingType,
  project: i.project,
  notes: i.notes,
  entry_ids: i.entryIds,
});

function json(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

/** Runs a tool body; domain errors become tool errors the model can read. */
function tool<A>(fn: (args: A) => unknown) {
  return async (args: A) => {
    try {
      return json(await fn(args));
    } catch (err) {
      if (err instanceof HttpError) {
        return { isError: true, content: [{ type: "text" as const, text: err.message }] };
      }
      throw err;
    }
  };
}

const localDate_ = z.iso.date().describe(`Local date (${TIME_ZONE}), YYYY-MM-DD`);

export function createMcpServer(db: DB, now: () => number): McpServer {
  const server = new McpServer({ name: "hourglass", version: "1.0.0" }, { instructions: instructions(db) });

  server.registerTool(
    "list_tickets",
    {
      title: "List tickets",
      description: "Tickets with key, title, Notion URL and Notion page ID (either may be null).",
      inputSchema: {
        search: z.string().optional().describe("Filter by key or title"),
        include_archived: z.boolean().optional().describe("Include archived tickets (default false)"),
      },
      annotations: { readOnlyHint: true },
    },
    tool(({ search, include_archived }: { search?: string; include_archived?: boolean }) =>
      listTickets(db, { search, archived: include_archived ? "all" : false }).map(ticketView),
    ),
  );

  server.registerTool(
    "list_entries",
    {
      title: "List time entries",
      description: "Raw (unrounded) time entries overlapping a local date range, inclusive.",
      inputSchema: {
        from: localDate_,
        to: localDate_,
        ticket: z.string().optional().describe("Ticket key, e.g. REQ-123"),
        posted: z.boolean().optional().describe("true: posted only; false: unposted only; omit: all"),
      },
      annotations: { readOnlyHint: true },
    },
    tool(({ from, to, ticket, posted }: { from: string; to: string; ticket?: string; posted?: boolean }) => {
      if (from > to) throw badRequest("'from' must not be after 'to'");
      let ticketId: number | undefined;
      if (ticket) {
        const t = findTicketByKey(db, ticket);
        if (!t) throw badRequest(`Unknown ticket ${ticket}`);
        ticketId = t.id;
      }
      const n = now();
      return listEntries(db, { from, to, ticketId, posted }).map((e) => entryView(e, n));
    }),
  );

  server.registerTool(
    "aggregate",
    {
      title: "Aggregate entries",
      description:
        "Groups finished entries per ticket per local day (and billing type), split at local midnight, " +
        "with hours rounded up to the rounding setting. Pass entry_ids, or from and to. " +
        "Each item maps to one Notion worklog.",
      inputSchema: {
        entry_ids: z.array(z.number().int().positive()).optional(),
        from: localDate_.optional(),
        to: localDate_.optional(),
        unposted_only: z.boolean().optional().describe("With from/to: only entries not yet posted"),
      },
      annotations: { readOnlyHint: true },
    },
    tool(
      (args: { entry_ids?: number[]; from?: string; to?: string; unposted_only?: boolean }) => {
        let res;
        if (args.entry_ids?.length) res = aggregate(db, { entryIds: args.entry_ids });
        else if (args.from && args.to)
          res = aggregate(db, { from: args.from, to: args.to, unpostedOnly: args.unposted_only });
        else throw badRequest("Pass entry_ids, or both from and to");
        return {
          items: res.items.map(itemView),
          total_raw_minutes: res.totalRawMinutes,
          total_hours: res.totalHours,
          rounding_minutes: res.roundingMinutes,
          skipped_running_entry_ids: res.skippedRunningEntryIds,
        };
      },
    ),
  );

  server.registerTool(
    "mark_posted",
    {
      title: "Mark entries as posted",
      description: "Marks entries as posted to Notion and links them to the worklog page.",
      inputSchema: {
        entry_ids: z.array(z.number().int().positive()).min(1),
        notion_worklog_url: z.string().url().describe("URL of the Notion worklog page"),
      },
      annotations: { idempotentHint: true },
    },
    tool(({ entry_ids, notion_worklog_url }: { entry_ids: number[]; notion_worklog_url: string }) => {
      const n = now();
      return markPosted(db, entry_ids, true, notion_worklog_url, n).map((e) => entryView(e, n));
    }),
  );

  server.registerTool(
    "start_timer",
    {
      title: "Start timer",
      description: "Starts a timer on a ticket. Stops any running timer first.",
      inputSchema: { ticket_key: z.string().describe("Ticket key, e.g. REQ-123") },
    },
    tool(({ ticket_key }: { ticket_key: string }) => {
      const t = findTicketByKey(db, ticket_key);
      if (!t) throw badRequest(`Unknown ticket ${ticket_key}`);
      const n = now();
      const res = startTimer(db, t.id, n);
      return { running: entryView(res.entry, n), stopped: res.stopped ? entryView(res.stopped, n) : null };
    }),
  );

  server.registerTool(
    "stop_timer",
    {
      title: "Stop timer",
      description: "Stops the running timer, if any.",
      inputSchema: {},
    },
    tool(() => {
      const n = now();
      const stopped = stopTimer(db, n);
      return { stopped: stopped ? entryView(stopped, n) : null };
    }),
  );

  return server;
}

/** Stateless Streamable HTTP: a fresh server and transport per request. */
export function mcpHandler(db: DB, now: () => number) {
  return async (req: Request, res: Response) => {
    const server = createMcpServer(db, now);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("MCP request failed", err);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  };
}
