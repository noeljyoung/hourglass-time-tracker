import { createContext, createSignal, createStore, reconcile, snapshot } from "solid-js";
import { api, type Entry, type EntryInput, type EntryPatch, type Settings, type Ticket } from "./api";
import { addDays, todayLocal, weekStartOf } from "./time";

const POSTED_CONFIRM =
  "This entry is already posted to Notion.\n\n" +
  "Changing it clears the posted flag so it is picked up on the next post. " +
  "The existing Notion worklog is not changed.\n\nContinue?";

const POSTED_DELETE_CONFIRM =
  "This entry is already posted to Notion. Delete it anyway?\n\n" +
  "The existing Notion worklog is not changed.";

type Fields = Pick<Entry, "ticketId" | "startAt" | "endAt" | "note" | "billingType">;

type UndoOp =
  | {
      kind: "update";
      id: number;
      before: EntryPatch;
      /** Posted state before the change, restored on undo. */
      posted: { notionWorklogUrl: string | null } | null;
    }
  | { kind: "delete"; entry: Entry };

export function createAppState() {
  const [state, setState] = createStore({
    tickets: [] as Ticket[],
    entries: [] as Entry[],
    running: null as Entry | null,
    /** Ticket of the last finished entry; the start shortcut resumes it. */
    lastTicket: null as Ticket | null,
    settings: { roundingMinutes: 15, billingTypeOptions: [], projectOptions: [], postingInstructions: "" } as Settings,
    weekStart: weekStartOf(todayLocal()),
    selectedId: null as number | null,
    toast: null as string | null,
  });
  const [now, setNow] = createSignal(Date.now());

  const undoStack: UndoOp[] = [];
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  // Guards against an older week load overwriting a newer one.
  let weekLoadSeq = 0;

  function toast(msg: string) {
    setState((s) => {
      s.toast = msg;
    });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => setState((s) => void (s.toast = null)), 5000);
  }

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await fn();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err));
      return undefined;
    }
  }

  // Server data is merged with reconcile so unchanged records keep their identity
  // and only readers of the fields that moved re-run.
  function putEntry(e: Entry) {
    setState((s) => {
      const i = s.entries.findIndex((x) => x.id === e.id);
      if (i >= 0) reconcile(e, "id")(s.entries[i]!);
      else s.entries.push(e);
      if (s.running?.id === e.id) {
        if (e.endAt === null) reconcile(e, "id")(s.running);
        else s.running = null;
      }
    });
  }

  function removeEntry(id: number) {
    setState((s) => {
      const i = s.entries.findIndex((x) => x.id === id);
      if (i >= 0) s.entries.splice(i, 1);
      if (s.selectedId === id) s.selectedId = null;
      if (s.running?.id === id) s.running = null;
    });
  }

  async function loadWeek(weekStart: string) {
    const seq = ++weekLoadSeq;
    const entries = await run(() => api.listEntries({ from: weekStart, to: addDays(weekStart, 6) }));
    if (entries && seq === weekLoadSeq) setState((s) => void reconcile(entries, "id")(s.entries));
  }

  async function loadTimer() {
    const res = await run(() => api.timer());
    if (!res) return;
    setRunning(res.running);
    setState((s) => {
      if (res.lastTicket && s.lastTicket?.id === res.lastTicket.id) reconcile(res.lastTicket, "id")(s.lastTicket);
      else s.lastTicket = res.lastTicket;
    });
  }

  function setRunning(e: Entry | null) {
    setState((s) => {
      if (e && s.running && s.running.id === e.id) reconcile(e, "id")(s.running);
      else s.running = e;
    });
  }

  async function loadTickets() {
    const tickets = await run(() => api.listTickets());
    if (tickets) setState((s) => void reconcile(tickets, "id")(s.tickets));
  }

  async function loadSettings() {
    const settings = await run(() => api.settings());
    if (settings) setState((s) => void reconcile(settings)(s.settings));
  }

  const actions = {
    now,
    tick: () => setNow(Date.now()),
    toast,

    loadAll: (weekStart: string) =>
      Promise.all([loadTickets(), loadSettings(), loadTimer(), loadWeek(weekStart)]),
    loadTickets,

    /** Re-fetches the shown week and the timer (e.g. after the Logs screen changed entries). */
    reloadWeek(weekStart: string) {
      void loadWeek(weekStart);
      void loadTimer();
    },

    setWeek(weekStart: string) {
      setState((s) => {
        s.weekStart = weekStart;
        s.selectedId = null;
      });
      void loadWeek(weekStart);
    },

    select(id: number | null) {
      setState((s) => void (s.selectedId = id));
    },

    /** Adds a new ticket or merges an updated one, everywhere it is shown. */
    putTicket(t: Ticket) {
      setState((s) => {
        const i = s.tickets.findIndex((x) => x.id === t.id);
        if (i >= 0) reconcile(t, "id")(s.tickets[i]!);
        else s.tickets.push(t);
        s.tickets.sort((a, b) => a.key.localeCompare(b.key));
        // Entries carry their own copy of the ticket.
        for (const e of s.entries) if (e.ticketId === t.id) reconcile(t, "id")(e.ticket);
        if (s.running?.ticketId === t.id) reconcile(t, "id")(s.running.ticket);
        if (s.lastTicket?.id === t.id) reconcile(t, "id")(s.lastTicket);
      });
    },

    async startTimer(ticketId: number, weekStart: string, billingType?: string | null) {
      const res = await run(() => api.startTimer(ticketId, billingType));
      if (!res) return undefined;
      setRunning(res.entry);
      await loadWeek(weekStart);
      return res.entry;
    },

    async stopTimer(weekStart: string) {
      const res = await run(() => api.stopTimer());
      if (!res) return;
      setRunning(null);
      await Promise.all([loadWeek(weekStart), loadTimer()]);
    },

    async updateSettings(patch: Partial<Settings>) {
      const settings = await run(() => api.updateSettings(patch));
      if (settings) setState((s) => void reconcile(settings)(s.settings));
      return !!settings;
    },

    async createEntry(input: EntryInput): Promise<Entry | undefined> {
      const e = await run(() => api.createEntry(input));
      if (e) putEntry(e);
      return e;
    },

    /**
     * Applies a change. Posted entries ask for confirmation first; returns
     * false if the user cancels or the request fails (local state is restored).
     */
    async updateEntry(entry: Entry, patch: EntryPatch, opts: { undoable?: boolean } = {}) {
      const current = snapshot(entry) as Entry;
      const changed = changedFields(current, patch);
      if (!Object.keys(changed).length) return true;
      if (current.postedAt && !confirm(POSTED_CONFIRM)) return false;

      // Optimistic: show the new times right away.
      putEntry({ ...current, ...changed } as Entry);
      try {
        const updated = await api.updateEntry(current.id, changed, !!current.postedAt);
        putEntry(updated);
        if (opts.undoable !== false) {
          const before: EntryPatch = {};
          for (const k of Object.keys(changed) as (keyof EntryPatch)[]) {
            // A running entry's end cannot be set back to null.
            if (k === "endAt" && current.endAt === null) continue;
            (before as Record<string, unknown>)[k] = current[k];
          }
          undoStack.push({
            kind: "update",
            id: current.id,
            before,
            posted: current.postedAt ? { notionWorklogUrl: current.notionWorklogUrl } : null,
          });
        }
        return true;
      } catch (err) {
        putEntry(current);
        toast(err instanceof Error ? err.message : String(err));
        return false;
      }
    },

    async deleteEntry(entry: Entry) {
      const current = snapshot(entry) as Entry;
      if (current.postedAt && !confirm(POSTED_DELETE_CONFIRM)) return false;
      const res = await run(() => api.deleteEntry(current.id, !!current.postedAt));
      if (!res) return false;
      removeEntry(current.id);
      // A running entry cannot be recreated as running, so it is not undoable.
      if (current.endAt !== null) undoStack.push({ kind: "delete", entry: current });
      if (current.endAt === null) void loadTimer();
      return true;
    },

    async duplicate(entry: Entry) {
      const start = Date.parse(entry.startAt);
      const end = entry.endAt ? Date.parse(entry.endAt) : Date.now();
      const copy = await actions.createEntry({
        ticketId: entry.ticketId,
        startAt: new Date(end).toISOString(),
        endAt: new Date(end + (end - start)).toISOString(),
        note: entry.note,
        billingType: entry.billingType,
      });
      if (copy) actions.select(copy.id);
    },

    canUndo: () => undoStack.length > 0,

    async undo() {
      const op = undoStack.pop();
      if (!op) return;
      try {
        if (op.kind === "update") {
          let e = await api.updateEntry(op.id, op.before, true);
          if (op.posted) [e] = (await api.markPosted([op.id], true, op.posted.notionWorklogUrl)) as [Entry];
          putEntry(e);
        } else {
          const { entry } = op;
          const e = await api.createEntry({
            ticketId: entry.ticketId,
            startAt: entry.startAt,
            endAt: entry.endAt!,
            note: entry.note,
            billingType: entry.billingType,
            postedAt: entry.postedAt,
            notionWorklogUrl: entry.notionWorklogUrl,
          });
          // Later ops may still reference the old id.
          for (const o of undoStack) if (o.kind === "update" && o.id === entry.id) o.id = e.id;
          putEntry(e);
        }
      } catch (err) {
        toast(`Undo failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  };

  return [state, actions] as const;
}

function changedFields(e: Fields, patch: EntryPatch): EntryPatch {
  const out: EntryPatch = {};
  const norm = (v: string | null | undefined) => (v?.trim() ? v.trim() : null);
  if (patch.ticketId !== undefined && patch.ticketId !== e.ticketId) out.ticketId = patch.ticketId;
  if (patch.startAt !== undefined && Date.parse(patch.startAt) !== Date.parse(e.startAt))
    out.startAt = patch.startAt;
  if (patch.endAt !== undefined && (e.endAt === null || Date.parse(patch.endAt) !== Date.parse(e.endAt)))
    out.endAt = patch.endAt;
  if (patch.note !== undefined && norm(patch.note) !== norm(e.note)) out.note = norm(patch.note);
  if (patch.billingType !== undefined && norm(patch.billingType) !== norm(e.billingType))
    out.billingType = norm(patch.billingType);
  return out;
}

export type AppState = ReturnType<typeof createAppState>;
export const AppContext = createContext<AppState>();
