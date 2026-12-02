import type { DB } from "../db.js";
import { badRequest } from "../errors.js";
import { roundUpHours, splitByLocalDay } from "../time.js";
import { getEntriesByIds, listEntries, type Entry } from "./entries.js";
import { getSettings } from "./settings.js";

export interface AggregateItem {
  /** Local date in the display time zone. */
  date: string;
  ticket: { id: number; key: string; title: string; notionUrl: string | null; notionPageId: string | null };
  rawMinutes: number;
  /** rawMinutes rounded up to the rounding step, as decimal hours. */
  hours: number;
  billingType: string | null;
  project: string | null;
  notes: string[];
  entryIds: number[];
}

export interface AggregateResult {
  items: AggregateItem[];
  totalRawMinutes: number;
  /** Sum of the rounded hours of each item. */
  totalHours: number;
  roundingMinutes: number;
  /** Running entries that were requested but left out. */
  skippedRunningEntryIds: number[];
}

export type AggregateRequest =
  | { entryIds: number[] }
  | { from: string; to: string; unpostedOnly?: boolean };

export function aggregate(db: DB, req: AggregateRequest): AggregateResult {
  let entries: Entry[];
  let inRange: (date: string) => boolean = () => true;

  if ("entryIds" in req) {
    entries = getEntriesByIds(db, req.entryIds);
  } else {
    if (req.from > req.to) throw badRequest("'from' must not be after 'to'");
    entries = listEntries(db, {
      from: req.from,
      to: req.to,
      posted: req.unpostedOnly ? false : undefined,
    });
    // Entries crossing the range edge only contribute the in-range days.
    inRange = (d) => d >= req.from && d <= req.to;
  }

  const skippedRunningEntryIds = entries.filter((e) => e.endAt === null).map((e) => e.id);
  const { roundingMinutes } = getSettings(db);
  const items = aggregateEntries(
    entries.filter((e) => e.endAt !== null),
    roundingMinutes,
    inRange,
  );

  return {
    items,
    totalRawMinutes: items.reduce((s, i) => s + i.rawMinutes, 0),
    totalHours: Math.round(items.reduce((s, i) => s + i.hours, 0) * 100) / 100,
    roundingMinutes,
    skippedRunningEntryIds,
  };
}

/**
 * Groups finished entries per (ticket, local date, billing type). Entries that
 * cross local midnight are split. Hours are rounded up per group.
 */
export function aggregateEntries(
  entries: Entry[],
  roundingMinutes: number,
  inRange: (date: string) => boolean = () => true,
): AggregateItem[] {
  interface Group {
    item: Omit<AggregateItem, "rawMinutes" | "hours">;
    ms: number;
    entryIds: Set<number>;
    notes: Set<string>;
  }
  const groups = new Map<string, Group>();

  for (const e of entries) {
    if (e.endAt === null) continue;
    const t = e.ticket;
    for (const seg of splitByLocalDay(Date.parse(e.startAt), Date.parse(e.endAt))) {
      if (!inRange(seg.date)) continue;
      const billingType = e.effectiveBillingType;
      const key = JSON.stringify([t.id, seg.date, billingType]);
      let g = groups.get(key);
      if (!g) {
        g = {
          item: {
            date: seg.date,
            ticket: {
              id: t.id,
              key: t.key,
              title: t.title,
              notionUrl: t.notionUrl,
              notionPageId: t.notionPageId,
            },
            billingType,
            project: t.defaultProject,
            notes: [],
            entryIds: [],
          },
          ms: 0,
          entryIds: new Set(),
          notes: new Set(),
        };
        groups.set(key, g);
      }
      g.ms += seg.ms;
      g.entryIds.add(e.id);
      if (e.note) g.notes.add(e.note);
    }
  }

  return [...groups.values()]
    .map((g) => ({
      ...g.item,
      rawMinutes: Math.round(g.ms / 60_000),
      hours: roundUpHours(g.ms, roundingMinutes),
      notes: [...g.notes],
      entryIds: [...g.entryIds],
    }))
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.ticket.key.localeCompare(b.ticket.key) ||
        (a.billingType ?? "").localeCompare(b.billingType ?? ""),
    );
}
