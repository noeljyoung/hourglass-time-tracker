import type { DB } from "../db.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { localRange, toIso } from "../time.js";
import { getTicket, getTicketsByIds, type Ticket } from "./tickets.js";

interface EntryRow {
  id: number;
  ticket_id: number;
  start_at: string;
  end_at: string | null;
  note: string | null;
  billing_type: string | null;
  posted_at: string | null;
  notion_worklog_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface Entry {
  id: number;
  ticketId: number;
  ticket: Ticket;
  startAt: string;
  /** null while the timer is running. */
  endAt: string | null;
  note: string | null;
  /** Override; null means the ticket default applies. */
  billingType: string | null;
  /** billingType ?? ticket.defaultBillingType */
  effectiveBillingType: string | null;
  postedAt: string | null;
  notionWorklogUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

function hydrate(db: DB, rows: EntryRow[]): Entry[] {
  const tickets = getTicketsByIds(
    db,
    rows.map((r) => r.ticket_id),
  );
  return rows.map((r) => {
    const ticket = tickets.get(r.ticket_id)!;
    return {
      id: r.id,
      ticketId: r.ticket_id,
      ticket,
      startAt: r.start_at,
      endAt: r.end_at,
      note: r.note,
      billingType: r.billing_type,
      effectiveBillingType: r.billing_type ?? ticket.defaultBillingType,
      postedAt: r.posted_at,
      notionWorklogUrl: r.notion_worklog_url,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

export interface ListEntriesQuery {
  /** Local dates in the display time zone, inclusive. Entries overlapping the range are returned. */
  from?: string;
  to?: string;
  ticketId?: number;
  posted?: boolean;
  /** Exclude the running entry. */
  finishedOnly?: boolean;
}

export function listEntries(db: DB, q: ListEntriesQuery = {}): Entry[] {
  const where: string[] = [];
  const params: Record<string, unknown> = {};
  if (q.from) {
    where.push("(end_at IS NULL OR end_at > @fromIso)");
    params.fromIso = toIso(localRange(q.from, q.from).startMs);
  }
  if (q.to) {
    where.push("start_at < @toIso");
    params.toIso = toIso(localRange(q.to, q.to).endMs);
  }
  if (q.ticketId !== undefined) {
    where.push("ticket_id = @ticketId");
    params.ticketId = q.ticketId;
  }
  if (q.posted !== undefined) where.push(q.posted ? "posted_at IS NOT NULL" : "posted_at IS NULL");
  if (q.finishedOnly) where.push("end_at IS NOT NULL");
  const sql = `SELECT * FROM time_entries ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
               ORDER BY start_at, id`;
  return hydrate(db, db.prepare(sql).all(params) as EntryRow[]);
}

export function getEntry(db: DB, id: number): Entry {
  const row = db.prepare("SELECT * FROM time_entries WHERE id = ?").get(id) as EntryRow | undefined;
  if (!row) throw notFound(`Entry ${id} not found`);
  return hydrate(db, [row])[0]!;
}

export function getEntriesByIds(db: DB, ids: number[]): Entry[] {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const rows = db
    .prepare(
      `SELECT * FROM time_entries WHERE id IN (${unique.map(() => "?").join(",")}) ORDER BY start_at, id`,
    )
    .all(...unique) as EntryRow[];
  if (rows.length !== unique.length) {
    const found = new Set(rows.map((r) => r.id));
    throw notFound(`Entries not found: ${unique.filter((id) => !found.has(id)).join(", ")}`);
  }
  return hydrate(db, rows);
}

export function getRunningEntry(db: DB): Entry | null {
  const row = db.prepare("SELECT * FROM time_entries WHERE end_at IS NULL").get() as
    | EntryRow
    | undefined;
  return row ? hydrate(db, [row])[0]! : null;
}

/**
 * Ticket of the most recently finished entry, for "resume last". Entries that
 * end in the future (planned on the calendar) are ignored.
 */
export function getLastTicket(db: DB, now: number): Ticket | null {
  const id = db
    .prepare(
      `SELECT ticket_id FROM time_entries
       WHERE end_at IS NOT NULL AND end_at <= ?
       ORDER BY end_at DESC, id DESC LIMIT 1`,
    )
    .pluck()
    .get(toIso(now)) as number | undefined;
  return id === undefined ? null : getTicket(db, id);
}

export interface EntryInput {
  ticketId: number;
  startAt: string;
  endAt: string;
  note?: string | null;
  billingType?: string | null;
  /** Only used to restore a deleted entry (undo). */
  postedAt?: string | null;
  notionWorklogUrl?: string | null;
}

export function createEntry(db: DB, input: EntryInput, now: number): Entry {
  getTicket(db, input.ticketId);
  const startAt = normIso(input.startAt);
  const endAt = normIso(input.endAt);
  if (endAt <= startAt) throw badRequest("End must be after start");
  const nowIso = toIso(now);
  const info = db
    .prepare(
      `INSERT INTO time_entries
         (ticket_id, start_at, end_at, note, billing_type, posted_at, notion_worklog_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.ticketId,
      startAt,
      endAt,
      emptyToNull(input.note),
      emptyToNull(input.billingType),
      input.postedAt ? normIso(input.postedAt) : null,
      input.postedAt ? emptyToNull(input.notionWorklogUrl) : null,
      nowIso,
      nowIso,
    );
  return getEntry(db, Number(info.lastInsertRowid));
}

export interface EntryPatch {
  ticketId?: number;
  startAt?: string;
  /** Setting endAt on the running entry stops it. It cannot be set back to null. */
  endAt?: string;
  note?: string | null;
  billingType?: string | null;
}

/**
 * Updates an entry. Changing a posted entry requires `confirmUnpost` and clears
 * its posted state so it is picked up by the next post.
 */
export function updateEntry(
  db: DB,
  id: number,
  patch: EntryPatch,
  opts: { confirmUnpost?: boolean },
  now: number,
): Entry {
  return db.transaction(() => {
    const current = getEntry(db, id);
    if (patch.ticketId !== undefined) getTicket(db, patch.ticketId);

    const startAt = patch.startAt !== undefined ? normIso(patch.startAt) : current.startAt;
    const endAt = patch.endAt !== undefined ? normIso(patch.endAt) : current.endAt;
    if (endAt !== null && endAt <= startAt) throw badRequest("End must be after start");
    if (endAt === null && startAt > toIso(now)) {
      throw badRequest("A running entry cannot start in the future");
    }

    const next = {
      ticket_id: patch.ticketId ?? current.ticketId,
      start_at: startAt,
      end_at: endAt,
      note: patch.note !== undefined ? emptyToNull(patch.note) : current.note,
      billing_type:
        patch.billingType !== undefined ? emptyToNull(patch.billingType) : current.billingType,
    };
    const changed =
      next.ticket_id !== current.ticketId ||
      next.start_at !== current.startAt ||
      next.end_at !== current.endAt ||
      next.note !== current.note ||
      next.billing_type !== current.billingType;
    if (!changed) return current;

    const unpost = current.postedAt !== null;
    if (unpost && !opts.confirmUnpost) {
      throw conflict("Entry is posted to Notion; confirm to edit it and clear the posted flag");
    }

    db.prepare(
      `UPDATE time_entries SET
         ticket_id = @ticket_id, start_at = @start_at, end_at = @end_at, note = @note,
         billing_type = @billing_type, updated_at = @updated_at
         ${unpost ? ", posted_at = NULL, notion_worklog_url = NULL" : ""}
       WHERE id = @id`,
    ).run({ ...next, updated_at: toIso(now), id });
    return getEntry(db, id);
  })();
}

export function deleteEntry(db: DB, id: number, opts: { confirmUnpost?: boolean }): Entry {
  const current = getEntry(db, id);
  if (current.postedAt !== null && !opts.confirmUnpost) {
    throw conflict("Entry is posted to Notion; confirm to delete it");
  }
  db.prepare("DELETE FROM time_entries WHERE id = ?").run(id);
  return current;
}

export function markPosted(
  db: DB,
  ids: number[],
  posted: boolean,
  notionWorklogUrl: string | null | undefined,
  now: number,
): Entry[] {
  return db.transaction(() => {
    const entries = getEntriesByIds(db, ids);
    const running = entries.filter((e) => e.endAt === null);
    if (posted && running.length) {
      throw badRequest(`Running entries cannot be posted: ${running.map((e) => e.id).join(", ")}`);
    }
    const stmt = db.prepare(
      `UPDATE time_entries SET posted_at = ?, notion_worklog_url = ?, updated_at = ? WHERE id = ?`,
    );
    const nowIso = toIso(now);
    for (const e of entries) {
      if (posted) stmt.run(nowIso, emptyToNull(notionWorklogUrl) ?? e.notionWorklogUrl, nowIso, e.id);
      else stmt.run(null, null, nowIso, e.id);
    }
    return getEntriesByIds(db, ids);
  })();
}

// ---- timer ----

export interface StartResult {
  entry: Entry;
  /** The entry that was running before and got stopped, if any. */
  stopped: Entry | null;
}

/**
 * Starts a timer. Stops any running entry first; a no-op if that ticket is already running
 * (with the same billing type, when one is given).
 * billingType: the new entry's billing type; null or omitted means the ticket default.
 */
export function startTimer(db: DB, ticketId: number, now: number, billingType?: string | null): StartResult {
  const bt = billingType?.trim() || null;
  return db.transaction(() => {
    getTicket(db, ticketId);
    const running = getRunningEntry(db);
    if (running?.ticketId === ticketId && (billingType === undefined || running.billingType === bt)) {
      return { entry: running, stopped: null };
    }
    const stopped = running ? stopRunning(db, running, now) : null;
    const nowIso = toIso(now);
    const info = db
      .prepare(
        `INSERT INTO time_entries (ticket_id, start_at, billing_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(ticketId, nowIso, bt, nowIso, nowIso);
    return { entry: getEntry(db, Number(info.lastInsertRowid)), stopped };
  })();
}

export function stopTimer(db: DB, now: number): Entry | null {
  return db.transaction(() => {
    const running = getRunningEntry(db);
    return running ? stopRunning(db, running, now) : null;
  })();
}

function stopRunning(db: DB, running: Entry, now: number): Entry {
  const nowIso = toIso(now);
  // Guard against a start edited past "now": never produce end < start.
  const endAt = nowIso > running.startAt ? nowIso : running.startAt;
  db.prepare("UPDATE time_entries SET end_at = ?, updated_at = ? WHERE id = ?").run(
    endAt,
    nowIso,
    running.id,
  );
  return getEntry(db, running.id);
}

function normIso(s: string): string {
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) throw badRequest(`Invalid timestamp: ${s}`);
  return toIso(ms);
}

function emptyToNull(v: string | null | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}
