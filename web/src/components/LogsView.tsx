import { createEffect, createMemo, createSignal, For, Show, useContext } from "solid-js";
import { api, type AggregateResult, type Entry } from "../api";
import { AppContext } from "../state";
import { addDays, fmtDate, fmtDuration, fmtTime, localDate, MINUTE, todayLocal, weekStartOf } from "../time";
import { ticketHue } from "./TicketPicker";
import { LockIcon } from "./WeekCalendar";

type Preset = "this-week" | "last-week" | "this-month" | "last-month" | "custom";
type Status = "all" | "unposted" | "posted";

function presetRange(p: Exclude<Preset, "custom">): { from: string; to: string } {
  const today = todayLocal();
  const monday = weekStartOf(today);
  const monthStart = (d: string) => `${d.slice(0, 8)}01`;
  const nextMonth = (d: string) => monthStart(addDays(monthStart(d), 32));
  switch (p) {
    case "this-week":
      return { from: monday, to: addDays(monday, 6) };
    case "last-week":
      return { from: addDays(monday, -7), to: addDays(monday, -1) };
    case "this-month":
      return { from: monthStart(today), to: addDays(nextMonth(today), -1) };
    case "last-month": {
      const prev = addDays(monthStart(today), -1);
      return { from: monthStart(prev), to: prev };
    }
  }
}

const durationMs = (e: Entry, now: number) =>
  (e.endAt ? Date.parse(e.endAt) : now) - Date.parse(e.startAt);

export function LogsView() {
  const [state, actions] = useContext(AppContext);

  const initial = presetRange("this-week");
  const [preset, setPreset] = createSignal<Preset>("this-week");
  const [from, setFrom] = createSignal(initial.from);
  const [to, setTo] = createSignal(initial.to);
  const [ticketId, setTicketId] = createSignal<number | null>(null);
  const [status, setStatus] = createSignal<Status>("unposted");

  const [entries, setEntries] = createSignal<Entry[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [selected, setSelected] = createSignal<ReadonlySet<number>>(new Set());
  const [aggregate, setAggregate] = createSignal<AggregateResult | null>(null);
  const [worklogUrl, setWorklogUrl] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  // Bumped to re-run the entries query after a write.
  const [version, setVersion] = createSignal(0);

  function applyPreset(p: Preset) {
    setPreset(p);
    if (p !== "custom") {
      const r = presetRange(p);
      setFrom(r.from);
      setTo(r.to);
    }
  }

  // ---- load entries when filters change ----
  let loadSeq = 0;
  createEffect(
    () => ({ from: from(), to: to(), ticketId: ticketId(), status: status(), v: version() }),
    (q) => {
      if (!q.from || !q.to || q.from > q.to) return;
      const seq = ++loadSeq;
      setLoading(true);
      api
        .listEntries({
          from: q.from,
          to: q.to,
          ticket: q.ticketId !== null ? String(q.ticketId) : undefined,
          posted: q.status === "all" ? undefined : q.status === "posted",
        })
        .then((list) => {
          if (seq !== loadSeq) return;
          setEntries(list);
          // Keep only selections that are still visible.
          const visible = new Set(list.map((e) => e.id));
          setSelected((s) => new Set([...s].filter((id) => visible.has(id))));
        })
        .catch((err: unknown) => actions.toast(err instanceof Error ? err.message : String(err)))
        .finally(() => seq === loadSeq && setLoading(false));
    },
  );

  // ---- aggregate the selection on the server (single source of rounding rules) ----
  let aggSeq = 0;
  createEffect(
    () => [...selected()].sort((a, b) => a - b),
    (ids) => {
      const seq = ++aggSeq;
      if (!ids.length) {
        setAggregate(null);
        return;
      }
      api
        .aggregate(ids)
        .then((res) => seq === aggSeq && setAggregate(res))
        .catch((err: unknown) => actions.toast(err instanceof Error ? err.message : String(err)));
    },
  );

  const selectable = createMemo(() => entries().filter((e) => e.endAt !== null));
  const unposted = createMemo(() => selectable().filter((e) => !e.postedAt));
  const allSelected = createMemo(
    () => selectable().length > 0 && selectable().every((e) => selected().has(e.id)),
  );
  const totalMs = createMemo(() => entries().reduce((s, e) => s + durationMs(e, actions.now()), 0));
  const selectedEntries = createMemo(() => entries().filter((e) => selected().has(e.id)));
  const selectedPosted = createMemo(() => selectedEntries().filter((e) => e.postedAt).length);

  function toggle(id: number) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function mark(posted: boolean) {
    const ids = [...selected()];
    if (!ids.length) return;
    setBusy(true);
    try {
      await api.markPosted(ids, posted, posted ? worklogUrl().trim() || null : null);
      setWorklogUrl("");
      if (status() !== "all") setSelected(new Set<number>());
      setVersion((v) => v + 1);
    } catch (err) {
      actions.toast(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="logs">
      <div class="logs-filters">
        <div class="segmented" role="group" aria-label="Date range">
          <For each={[
            ["this-week", "This week"],
            ["last-week", "Last week"],
            ["this-month", "This month"],
            ["last-month", "Last month"],
          ] as const}>
            {([p, label]) => (
              <button class={{ active: preset() === p }} onClick={() => applyPreset(p)}>
                {label}
              </button>
            )}
          </For>
        </div>
        <label class="inline">
          From
          <input
            type="date"
            value={from()}
            onInput={(e) => {
              setPreset("custom");
              setFrom(e.currentTarget.value);
            }}
          />
        </label>
        <label class="inline">
          To
          <input
            type="date"
            value={to()}
            onInput={(e) => {
              setPreset("custom");
              setTo(e.currentTarget.value);
            }}
          />
        </label>
        <label class="inline">
          Ticket
          <select onChange={(e) => setTicketId(e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
            <option value="" selected={ticketId() === null}>
              All tickets
            </option>
            <For each={state.tickets}>
              {(t) => (
                <option value={t.id} selected={ticketId() === t.id}>
                  {t.key} · {t.title}
                </option>
              )}
            </For>
          </select>
        </label>
        <div class="segmented" role="group" aria-label="Status">
          <For each={[
            ["all", "All"],
            ["unposted", "Unposted"],
            ["posted", "Posted"],
          ] as const}>
            {([s, label]) => (
              <button class={{ active: status() === s }} onClick={() => setStatus(s)}>
                {label}
              </button>
            )}
          </For>
        </div>
      </div>

      <div class="logs-body">
        <section class="logs-table-wrap">
          <div class="logs-toolbar">
            <button onClick={() => setSelected(new Set(selectable().map((e) => e.id)))} disabled={!selectable().length}>
              Select all
            </button>
            <button onClick={() => setSelected(new Set(unposted().map((e) => e.id)))} disabled={!unposted().length}>
              Select all unposted
            </button>
            <button onClick={() => setSelected(new Set<number>())} disabled={!selected().size}>
              Clear
            </button>
            <span class="muted">
              {entries().length} entries · {fmtDuration(totalMs())}
              <Show when={loading()}> · loading…</Show>
            </span>
          </div>

          <table class="logs-table">
            <thead>
              <tr>
                <th class="check">
                  <input
                    type="checkbox"
                    checked={allSelected()}
                    disabled={!selectable().length}
                    onChange={() =>
                      setSelected(allSelected() ? new Set<number>() : new Set(selectable().map((e) => e.id)))
                    }
                    aria-label="Select all"
                  />
                </th>
                <th>Date</th>
                <th>Ticket</th>
                <th>Time</th>
                <th class="num">Duration</th>
                <th>Note</th>
                <th>Posted</th>
              </tr>
            </thead>
            <tbody>
              <For each={entries()} fallback={
                <tr>
                  <td colspan={7} class="empty">
                    No entries for these filters.
                  </td>
                </tr>
              }>
                {(e) => (
                  <tr class={{ selected: selected().has(e.id), posted: !!e.postedAt }} onClick={(ev) => {
                    if ((ev.target as HTMLElement).closest("a, input")) return;
                    if (e.endAt) toggle(e.id);
                  }}>
                    <td class="check">
                      <input
                        type="checkbox"
                        checked={selected().has(e.id)}
                        disabled={!e.endAt}
                        title={e.endAt ? undefined : "Running entries cannot be selected"}
                        onChange={() => toggle(e.id)}
                      />
                    </td>
                    <td class="nowrap">{fmtDate(localDate(Date.parse(e.startAt)))}</td>
                    <td class="ticket-cell">
                      <span class="ticket-swatch" style={{ "--h": ticketHue(e.ticketId) }} />
                      <Show when={e.ticket.notionUrl} fallback={<strong>{e.ticket.key}</strong>}>
                        {(url) => (
                          <a href={url()} target="_blank" rel="noreferrer">
                            <strong>{e.ticket.key}</strong>
                          </a>
                        )}
                      </Show>
                      <span class="ticket-title">{e.ticket.title}</span>
                    </td>
                    <td class="nowrap num">
                      {fmtTime(Date.parse(e.startAt))}–{e.endAt ? fmtTime(Date.parse(e.endAt)) : "now"}
                    </td>
                    <td class="num">{fmtDuration(durationMs(e, actions.now()))}</td>
                    <td class="note-cell" title={e.note ?? ""}>
                      {e.note}
                    </td>
                    <td class="nowrap">
                      <Show when={e.postedAt} fallback={<span class="muted">—</span>}>
                        <Show when={e.notionWorklogUrl} fallback={<span><LockIcon /> Posted</span>}>
                          <a href={e.notionWorklogUrl!} target="_blank" rel="noreferrer">
                            <LockIcon /> Worklog ↗
                          </a>
                        </Show>
                      </Show>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </section>

        <aside class="aggregate-panel">
          <h3>Aggregate</h3>
          <Show
            when={selected().size > 0 && aggregate()}
            fallback={<p class="muted">Select entries to group them per ticket per day.</p>}
          >
            {(agg) => (
              <>
                <table class="agg-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Ticket</th>
                      <th class="num">Raw</th>
                      <th class="num">Hours</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={agg().items}>
                      {(item) => (
                        <tr title={item.notes.join("\n")}>
                          <td class="nowrap">{fmtDate(item.date)}</td>
                          <td>
                            <div class="ticket-cell">
                              <span class="ticket-swatch" style={{ "--h": ticketHue(item.ticket.id) }} />
                              <strong>{item.ticket.key}</strong>
                            </div>
                            <div class="agg-meta">
                              {[item.billingType ?? "No billing type", item.project].filter(Boolean).join(" · ")}
                              {" · "}
                              {item.entryIds.length} {item.entryIds.length === 1 ? "entry" : "entries"}
                            </div>
                          </td>
                          <td class="num">{fmtDuration(item.rawMinutes * MINUTE)}</td>
                          <td class="num strong">{item.hours.toFixed(2)}</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colspan={2}>Total</td>
                      <td class="num">{fmtDuration(agg().totalRawMinutes * MINUTE)}</td>
                      <td class="num strong">{agg().totalHours.toFixed(2)}</td>
                    </tr>
                  </tfoot>
                </table>
                <p class="muted small">
                  Rounded up to {agg().roundingMinutes} minutes per ticket per day.
                </p>

                <label>
                  Notion worklog URL (optional)
                  <input
                    type="url"
                    placeholder="https://www.notion.so/…"
                    value={worklogUrl()}
                    onInput={(e) => setWorklogUrl(e.currentTarget.value)}
                  />
                </label>
                <div class="actions">
                  <button
                    class="primary"
                    disabled={busy() || selectedPosted() === selected().size}
                    onClick={() => mark(true)}
                  >
                    Mark as posted
                  </button>
                  <button disabled={busy() || selectedPosted() === 0} onClick={() => mark(false)}>
                    Unmark
                  </button>
                </div>
                <Show when={selectedPosted() > 0 && selectedPosted() < selected().size}>
                  <p class="muted small">
                    {selectedPosted()} of {selected().size} selected entries are already posted.
                  </p>
                </Show>
              </>
            )}
          </Show>
        </aside>
      </div>
    </div>
  );
}
