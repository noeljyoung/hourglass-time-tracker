// Types mirror server/src/services/*. Keep in sync.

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

export interface Entry {
  id: number;
  ticketId: number;
  ticket: Ticket;
  startAt: string;
  endAt: string | null;
  note: string | null;
  billingType: string | null;
  effectiveBillingType: string | null;
  postedAt: string | null;
  notionWorklogUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Settings {
  roundingMinutes: number;
  billingTypeOptions: string[];
  projectOptions: string[];
  postingInstructions: string;
}

export interface AggregateItem {
  date: string;
  ticket: { id: number; key: string; title: string; notionUrl: string | null; notionPageId: string | null };
  rawMinutes: number;
  hours: number;
  billingType: string | null;
  project: string | null;
  notes: string[];
  entryIds: number[];
}

export interface AggregateResult {
  items: AggregateItem[];
  totalRawMinutes: number;
  totalHours: number;
  roundingMinutes: number;
  skippedRunningEntryIds: number[];
}

export interface Health {
  ok: boolean;
  migrations: number;
}

export interface TicketInput {
  key: string;
  title: string;
  notionUrl?: string | null;
  defaultBillingType?: string | null;
  defaultProject?: string | null;
}

export interface EntryInput {
  ticketId: number;
  startAt: string;
  endAt: string;
  note?: string | null;
  billingType?: string | null;
  postedAt?: string | null;
  notionWorklogUrl?: string | null;
}

export interface EntryPatch {
  ticketId?: number;
  startAt?: string;
  endAt?: string;
  note?: string | null;
  billingType?: string | null;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(res.status, data?.error ?? res.statusText);
  }
  return (await res.json()) as T;
}

const qs = (params: Record<string, string | number | boolean | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const api = {
  health: () => request<Health>("GET", "/health"),

  listTickets: (q: { search?: string; archived?: "true" | "false" | "all" } = {}) =>
    request<Ticket[]>("GET", `/tickets${qs(q)}`),
  createTicket: (input: TicketInput) => request<Ticket>("POST", "/tickets", input),
  updateTicket: (id: number, patch: Partial<TicketInput> & { archived?: boolean }) =>
    request<Ticket>("PATCH", `/tickets/${id}`, patch),

  listEntries: (q: { from?: string; to?: string; ticket?: string; posted?: boolean } = {}) =>
    request<Entry[]>("GET", `/entries${qs(q)}`),
  createEntry: (input: EntryInput) => request<Entry>("POST", "/entries", input),
  updateEntry: (id: number, patch: EntryPatch, confirmUnpost = false) =>
    request<Entry>("PATCH", `/entries/${id}`, { ...patch, confirmUnpost }),
  deleteEntry: (id: number, confirmUnpost = false) =>
    request<Entry>("DELETE", `/entries/${id}${qs({ confirmUnpost: confirmUnpost || undefined })}`),
  markPosted: (entryIds: number[], posted: boolean, notionWorklogUrl?: string | null) =>
    request<Entry[]>("POST", "/entries/mark-posted", { entryIds, posted, notionWorklogUrl }),

  timer: () => request<{ running: Entry | null; lastTicket: Ticket | null }>("GET", "/timer"),
  /** billingType: omit for the ticket default (and to keep a running timer on the same ticket). */
  startTimer: (ticketId: number, billingType?: string | null) =>
    request<{ entry: Entry; stopped: Entry | null }>("POST", "/timer/start", { ticketId, billingType }),
  stopTimer: () => request<{ stopped: Entry | null }>("POST", "/timer/stop", {}),

  aggregate: (entryIds: number[]) => request<AggregateResult>("POST", "/aggregate", { entryIds }),

  settings: () => request<Settings>("GET", "/settings"),
  updateSettings: (patch: Partial<Settings>) => request<Settings>("PATCH", "/settings", patch),
};
