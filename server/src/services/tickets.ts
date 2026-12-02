import type { DB } from "../db.js";
import { badRequest, conflict, isUniqueViolation, notFound } from "../errors.js";
import { parseNotionPageId } from "../notion.js";

interface TicketRow {
  id: number;
  key: string;
  title: string;
  notion_url: string | null;
  notion_page_id: string | null;
  default_billing_type: string | null;
  default_project: string | null;
  archived: number;
  created_at: string;
}

export interface Ticket {
  id: number;
  key: string;
  title: string;
  notionUrl: string | null;
  notionPageId: string | null;
  defaultBillingType: string | null;
  defaultProject: string | null;
  archived: boolean;
  createdAt: string;
}

export function toTicket(r: TicketRow): Ticket {
  return {
    id: r.id,
    key: r.key,
    title: r.title,
    notionUrl: r.notion_url,
    notionPageId: r.notion_page_id,
    defaultBillingType: r.default_billing_type,
    defaultProject: r.default_project,
    archived: r.archived === 1,
    createdAt: r.created_at,
  };
}

export interface ListTicketsQuery {
  search?: string;
  /** false (default): active only; true: archived only; "all": both. */
  archived?: boolean | "all";
}

export function listTickets(db: DB, q: ListTicketsQuery = {}): Ticket[] {
  const where: string[] = [];
  const params: Record<string, unknown> = {};
  const archived = q.archived ?? false;
  if (archived !== "all") {
    where.push("archived = @archived");
    params.archived = archived ? 1 : 0;
  }
  if (q.search?.trim()) {
    where.push("(key LIKE @search ESCAPE '\\' OR title LIKE @search ESCAPE '\\')");
    params.search = `%${q.search.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  }
  const sql = `SELECT * FROM tickets ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
               ORDER BY key COLLATE NOCASE`;
  return (db.prepare(sql).all(params) as TicketRow[]).map(toTicket);
}

export function getTicket(db: DB, id: number): Ticket {
  const row = db.prepare("SELECT * FROM tickets WHERE id = ?").get(id) as TicketRow | undefined;
  if (!row) throw notFound(`Ticket ${id} not found`);
  return toTicket(row);
}

export function findTicketByKey(db: DB, key: string): Ticket | null {
  const row = db
    .prepare("SELECT * FROM tickets WHERE key = ? COLLATE NOCASE")
    .get(normalizeKey(key)) as TicketRow | undefined;
  return row ? toTicket(row) : null;
}

export function getTicketsByIds(db: DB, ids: number[]): Map<number, Ticket> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const rows = db
    .prepare(`SELECT * FROM tickets WHERE id IN (${unique.map(() => "?").join(",")})`)
    .all(...unique) as TicketRow[];
  return new Map(rows.map((r) => [r.id, toTicket(r)]));
}

export interface TicketInput {
  key: string;
  title: string;
  notionUrl?: string | null;
  defaultBillingType?: string | null;
  defaultProject?: string | null;
}

export function createTicket(db: DB, input: TicketInput): Ticket {
  const key = normalizeKey(input.key);
  const notionUrl = emptyToNull(input.notionUrl);
  const notionPageId = notionUrl ? parseNotionPageId(notionUrl) : null;
  try {
    const info = db
      .prepare(
        `INSERT INTO tickets (key, title, notion_url, notion_page_id, default_billing_type, default_project)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        key,
        input.title.trim(),
        notionUrl,
        notionPageId,
        emptyToNull(input.defaultBillingType),
        emptyToNull(input.defaultProject),
      );
    return getTicket(db, Number(info.lastInsertRowid));
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict(`Ticket ${key} already exists`);
    throw err;
  }
}

export type TicketPatch = Partial<TicketInput> & { archived?: boolean };

export function updateTicket(db: DB, id: number, patch: TicketPatch): Ticket {
  getTicket(db, id);
  const sets: string[] = [];
  const params: Record<string, unknown> = { id };
  if (patch.key !== undefined) {
    sets.push("key = @key");
    params.key = normalizeKey(patch.key);
  }
  if (patch.title !== undefined) {
    sets.push("title = @title");
    params.title = patch.title.trim();
  }
  if (patch.notionUrl !== undefined) {
    sets.push("notion_url = @notionUrl", "notion_page_id = @notionPageId");
    params.notionUrl = emptyToNull(patch.notionUrl);
    params.notionPageId = params.notionUrl ? parseNotionPageId(params.notionUrl as string) : null;
  }
  if (patch.defaultBillingType !== undefined) {
    sets.push("default_billing_type = @defaultBillingType");
    params.defaultBillingType = emptyToNull(patch.defaultBillingType);
  }
  if (patch.defaultProject !== undefined) {
    sets.push("default_project = @defaultProject");
    params.defaultProject = emptyToNull(patch.defaultProject);
  }
  if (patch.archived !== undefined) {
    sets.push("archived = @archived");
    params.archived = patch.archived ? 1 : 0;
  }
  if (sets.length) {
    try {
      db.prepare(`UPDATE tickets SET ${sets.join(", ")} WHERE id = @id`).run(params);
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`Ticket ${String(params.key)} already exists`);
      throw err;
    }
  }
  return getTicket(db, id);
}

function normalizeKey(key: string): string {
  const k = key.trim().toUpperCase();
  if (!k) throw badRequest("Ticket key is required");
  return k;
}


function emptyToNull(v: string | null | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}
