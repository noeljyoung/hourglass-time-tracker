import express from "express";
import { z } from "zod";
import type { DB } from "../db.js";
import { badRequest } from "../errors.js";
import { TIME_ZONE } from "../time.js";
import { aggregate } from "../services/aggregate.js";
import {
  createEntry,
  deleteEntry,
  getLastTicket,
  getRunningEntry,
  listEntries,
  markPosted,
  startTimer,
  stopTimer,
  updateEntry,
} from "../services/entries.js";
import { getSettings, updateSettings } from "../services/settings.js";
import {
  createTicket,
  findTicketByKey,
  listTickets,
  updateTicket,
} from "../services/tickets.js";

// ---- schemas ----

const id = z.coerce.number().int().positive();
const isoInstant = z.iso.datetime({ offset: true });
const localDate = z.iso.date();
const optText = z.string().max(10_000).nullable().optional();
const optShort = z.string().max(200).nullable().optional();

const ticketCreate = z.object({
  key: z.string().min(1).max(50),
  title: z.string().trim().min(1).max(500),
  notionUrl: z.string().max(2000).nullable().optional(),
  defaultBillingType: optShort,
  defaultProject: optShort,
});
const ticketPatch = ticketCreate.partial().extend({ archived: z.boolean().optional() });
const ticketQuery = z.object({
  search: z.string().optional(),
  archived: z.enum(["true", "false", "all"]).optional(),
});

const entryCreate = z.object({
  ticketId: id,
  startAt: isoInstant,
  endAt: isoInstant,
  note: optText,
  billingType: optShort,
  postedAt: isoInstant.nullable().optional(),
  notionWorklogUrl: z.string().max(2000).nullable().optional(),
});
const entryPatch = z.object({
  ticketId: id.optional(),
  startAt: isoInstant.optional(),
  endAt: isoInstant.optional(),
  note: optText,
  billingType: optShort,
  confirmUnpost: z.boolean().optional(),
});
const entryQuery = z.object({
  from: localDate.optional(),
  to: localDate.optional(),
  ticket: z.string().optional(),
  posted: z.stringbool().optional(),
});
const confirmQuery = z.object({ confirmUnpost: z.stringbool().optional() });

const timerStart = z.intersection(
  z.union([z.object({ ticketId: id }), z.object({ ticketKey: z.string().min(1) })]),
  z.object({ billingType: optShort }),
);

const aggregateBody = z.union([
  z.object({ entryIds: z.array(id).min(1) }),
  z.object({ from: localDate, to: localDate, unpostedOnly: z.boolean().optional() }),
]);
const markPostedBody = z.object({
  entryIds: z.array(id).min(1),
  posted: z.boolean(),
  notionWorklogUrl: z.string().max(2000).nullable().optional(),
});

const settingsPatch = z.object({
  roundingMinutes: z.number().int().min(1).max(240).optional(),
  billingTypeOptions: z.array(z.string().trim().min(1)).optional(),
  projectOptions: z.array(z.string().trim().min(1)).optional(),
  /** Empty restores the default. */
  postingInstructions: z.string().max(20_000).optional(),
});

function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(z.prettifyError(r.error), r.error.issues);
  return r.data;
}

// ---- router ----

export function apiRouter(db: DB, now: () => number): express.Router {
  const r = express.Router();

  r.get("/health", (_req, res) => {
    const n = db.prepare("SELECT count(*) FROM schema_migrations").pluck().get() as number;
    res.json({ ok: true, migrations: n });
  });

  /** Client configuration: the display time zone the browser should use. */
  r.get("/config", (_req, res) => {
    res.json({ timeZone: TIME_ZONE });
  });

  // tickets
  r.get("/tickets", (req, res) => {
    const q = parse(ticketQuery, req.query);
    const archived = q.archived === "all" ? "all" : q.archived === "true";
    res.json(listTickets(db, { search: q.search, archived }));
  });
  r.post("/tickets", (req, res) => {
    res.status(201).json(createTicket(db, parse(ticketCreate, req.body)));
  });
  r.patch("/tickets/:id", (req, res) => {
    res.json(updateTicket(db, parse(id, req.params.id), parse(ticketPatch, req.body)));
  });

  // entries
  r.get("/entries", (req, res) => {
    const q = parse(entryQuery, req.query);
    let ticketId: number | undefined;
    if (q.ticket) {
      if (/^\d+$/.test(q.ticket)) ticketId = Number(q.ticket);
      else {
        const t = findTicketByKey(db, q.ticket);
        if (!t) return void res.json([]);
        ticketId = t.id;
      }
    }
    res.json(listEntries(db, { from: q.from, to: q.to, ticketId, posted: q.posted }));
  });
  r.post("/entries", (req, res) => {
    res.status(201).json(createEntry(db, parse(entryCreate, req.body), now()));
  });
  r.post("/entries/mark-posted", (req, res) => {
    const b = parse(markPostedBody, req.body);
    res.json(markPosted(db, b.entryIds, b.posted, b.notionWorklogUrl, now()));
  });
  r.patch("/entries/:id", (req, res) => {
    const { confirmUnpost, ...patch } = parse(entryPatch, req.body);
    res.json(updateEntry(db, parse(id, req.params.id), patch, { confirmUnpost }, now()));
  });
  r.delete("/entries/:id", (req, res) => {
    const q = parse(confirmQuery, req.query);
    res.json(deleteEntry(db, parse(id, req.params.id), q));
  });

  // timer
  r.get("/timer", (_req, res) => {
    res.json({ running: getRunningEntry(db), lastTicket: getLastTicket(db, now()) });
  });
  r.post("/timer/start", (req, res) => {
    const b = parse(timerStart, req.body);
    let ticketId: number;
    if ("ticketId" in b) ticketId = b.ticketId;
    else {
      const t = findTicketByKey(db, b.ticketKey);
      if (!t) throw badRequest(`Unknown ticket ${b.ticketKey}`);
      ticketId = t.id;
    }
    res.json(startTimer(db, ticketId, now(), b.billingType));
  });
  r.post("/timer/stop", (_req, res) => {
    res.json({ stopped: stopTimer(db, now()) });
  });

  // aggregation
  r.post("/aggregate", (req, res) => {
    res.json(aggregate(db, parse(aggregateBody, req.body)));
  });

  // settings
  r.get("/settings", (_req, res) => {
    res.json(getSettings(db));
  });
  r.patch("/settings", (req, res) => {
    res.json(updateSettings(db, parse(settingsPatch, req.body)));
  });

  r.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  return r;
}
