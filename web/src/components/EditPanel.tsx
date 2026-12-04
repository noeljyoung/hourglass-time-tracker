import { createMemo, createSignal, Show, useContext } from "solid-js";
import type { Entry, EntryPatch, Ticket } from "../api";
import { AppContext } from "../state";
import { atLocalTime, fmtDate, fmtDuration, fmtElapsed, fmtTime, localDate, MINUTE } from "../time";
import { OptionInput, TicketDialog } from "./TicketDialog";
import { TicketPicker } from "./TicketPicker";
import { LockIcon } from "./WeekCalendar";

/** Side panel for the selected entry. Remounted when the entry changes. */
export function EditPanel(props: { entry: Entry }) {
  const [state, actions] = useContext(AppContext);

  // Initial values; the panel is keyed on the entry object, so these reset after a save.
  const init = createMemo(() => {
    const e = props.entry;
    const start = Date.parse(e.startAt);
    return {
      ticket: e.ticket,
      date: localDate(start),
      start: fmtTime(start),
      end: e.endAt ? fmtTime(Date.parse(e.endAt)) : "",
      billingType: e.billingType ?? "",
      note: e.note ?? "",
    };
  });

  const [ticket, setTicket] = createSignal<Ticket>(() => init().ticket);
  const [date, setDate] = createSignal(() => init().date);
  const [start, setStart] = createSignal(() => init().start);
  const [end, setEnd] = createSignal(() => init().end);
  const [billingType, setBillingType] = createSignal(() => init().billingType);
  const [note, setNote] = createSignal(() => init().note);
  const [saving, setSaving] = createSignal(false);
  const [editingTicket, setEditingTicket] = createSignal(false);

  const running = () => props.entry.endAt === null;
  /** A timer already runs on this entry's ticket and billing type, so starting would do nothing. */
  const alreadyRunning = () =>
    !!state.running &&
    state.running.ticketId === props.entry.ticketId &&
    state.running.billingType === props.entry.billingType;
  let starting = false;

  /** Starts a new timer from now on this entry's ticket and billing type, then opens it. */
  async function startFromNow() {
    if (starting) return;
    starting = true;
    try {
      const e = props.entry;
      const started = await actions.startTimer(e.ticketId, state.weekStart, e.billingType);
      if (started) actions.select(started.id);
    } finally {
      starting = false;
    }
  }

  /** Only the fields the user changed; untouched times keep their seconds. */
  const patch = createMemo((): EntryPatch | null => {
    const i = init();
    const p: EntryPatch = {};
    if (ticket().id !== props.entry.ticketId) p.ticketId = ticket().id;
    const timesChanged = date() !== i.date || start() !== i.start || end() !== i.end;
    if (timesChanged) {
      if (!date() || !start() || (!running() && !end())) return null;
      const startMs = atLocalTime(date(), start());
      if (date() !== i.date || start() !== i.start) p.startAt = new Date(startMs).toISOString();
      if (!running()) {
        let endMs = atLocalTime(date(), end());
        // An end before the start means the entry runs past midnight.
        if (endMs <= startMs) endMs += 24 * 60 * MINUTE;
        p.endAt = new Date(endMs).toISOString();
      }
    }
    if (billingType().trim() !== i.billingType) p.billingType = billingType().trim() || null;
    if (note().trim() !== i.note.trim()) p.note = note().trim() || null;
    return p;
  });
  const dirty = () => {
    const p = patch();
    return !!p && Object.keys(p).length > 0;
  };

  const duration = createMemo(() => {
    if (running()) return actions.now() - Date.parse(props.entry.startAt);
    if (!date() || !start() || !end()) return 0;
    const s = atLocalTime(date(), start());
    let e = atLocalTime(date(), end());
    if (e <= s) e += 24 * 60 * MINUTE;
    return e - s;
  });

  async function save(ev: SubmitEvent) {
    ev.preventDefault();
    const p = patch();
    if (!p || !dirty()) return;
    setSaving(true);
    await actions.updateEntry(props.entry, p);
    setSaving(false);
  }

  return (
    <aside class="edit-panel">
      <header>
        <h3>{running() ? "Running entry" : "Edit entry"}</h3>
        <div class="header-actions">
          <Show when={!running()}>
            <button
              type="button"
              class="primary play"
              disabled={alreadyRunning()}
              onClick={() => void startFromNow()}
              title={
                alreadyRunning()
                  ? "A timer is already running on this ticket"
                  : "Start a new timer on this ticket from now (stops any running timer)"
              }
            >
              <PlayIcon /> Start now
            </button>
          </Show>
          <button class="icon" onClick={() => actions.select(null)} title="Close (Esc)">
            ×
          </button>
        </div>
      </header>

      <Show when={props.entry.postedAt}>
        <div class="posted-note">
          <LockIcon /> Posted {fmtDate(localDate(Date.parse(props.entry.postedAt!)))}
          <Show when={props.entry.notionWorklogUrl}>
            {" · "}
            <a href={props.entry.notionWorklogUrl!} target="_blank" rel="noreferrer">
              Worklog ↗
            </a>
          </Show>
          <p>Saving changes clears the posted flag.</p>
        </div>
      </Show>

      <form onSubmit={save}>
        <label>
          Ticket
          <TicketPicker value={ticket()} onSelect={(t) => setTicket(t)} />
        </label>
        <div class="ticket-meta">
          <Show when={ticket().notionUrl} fallback={<span class="ticket-link">{ticket().title}</span>}>
            {(url) => (
              <a class="ticket-link" href={url()} target="_blank" rel="noreferrer">
                {ticket().title} ↗
              </a>
            )}
          </Show>
          <button type="button" class="link" onClick={() => setEditingTicket(true)}>
            Edit ticket
          </button>
        </div>
        <Show when={!ticket().notionPageId}>
          <p class="ticket-warning">No Notion page linked: this ticket is skipped when posting.</p>
        </Show>
        <Show when={editingTicket()}>
          <TicketDialog
            ticket={ticket()}
            onClose={() => setEditingTicket(false)}
            onSaved={(t) => {
              actions.putTicket(t);
              setTicket(t);
            }}
          />
        </Show>

        <label>
          Date
          <input type="date" required value={date()} onInput={(e) => setDate(e.currentTarget.value)} />
        </label>

        <div class="row">
          <label>
            Start
            <input type="time" required value={start()} onInput={(e) => setStart(e.currentTarget.value)} />
          </label>
          <label>
            End
            <Show
              when={!running()}
              fallback={
                <button
                  type="button"
                  class="danger"
                  onClick={() => actions.stopTimer(state.weekStart)}
                >
                  Stop timer
                </button>
              }
            >
              <input type="time" required value={end()} onInput={(e) => setEnd(e.currentTarget.value)} />
            </Show>
          </label>
        </div>
        <p class="duration">
          Duration {running() ? fmtElapsed(duration()) : fmtDuration(duration())}
        </p>

        <label>
          Billing type
          <OptionInput
            options={state.settings.billingTypeOptions}
            value={billingType()}
            emptyLabel={`Ticket default${ticket().defaultBillingType ? ` (${ticket().defaultBillingType})` : ""}`}
            onChange={(v) => setBillingType(v)}
          />
        </label>

        <label>
          Note
          <textarea rows={4} value={note()} onInput={(e) => setNote(e.currentTarget.value)} />
        </label>

        <div class="actions">
          <button type="submit" class="primary" disabled={!dirty() || saving()}>
            Save
          </button>
          <button type="button" onClick={() => actions.duplicate(props.entry)}>
            Duplicate
          </button>
          <button type="button" class="danger-outline" onClick={() => actions.deleteEntry(props.entry)}>
            Delete
          </button>
        </div>
      </form>
    </aside>
  );
}

function PlayIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M2 1 L9 5 L2 9 Z" fill="currentColor" />
    </svg>
  );
}
