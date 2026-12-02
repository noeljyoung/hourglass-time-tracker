import { createMemo, createSignal, For, onSettled, Show, untrack, useContext } from "solid-js";
import { Portal } from "@solidjs/web";
import type { Entry } from "../api";
import { clampDayMinutes, layoutWeek, type Segment, type TimeOverride } from "../layout";
import { AppContext } from "../state";
import {
  addDays,
  DAY_MINUTES,
  daysBetween,
  fmtDayHeader,
  fmtDuration,
  fmtTime,
  fmtWeekRange,
  localDate,
  localMidnight,
  MINUTE,
  todayLocal,
  weekStartOf,
} from "../time";
import { EditPanel } from "./EditPanel";
import { TicketPicker, ticketHue } from "./TicketPicker";

/** Pixels per minute: 192px per hour. Keep in sync with the hour lines in styles.css. */
const PX = 3.2;
const SNAP = 15;
const DRAG_THRESHOLD = 4;
/** Auto-scroll while dragging: edge zone height and top speed (px per frame). */
const EDGE = 64;
const MAX_SCROLL_SPEED = 28;
const HOURS = Array.from({ length: 24 }, (_, h) => h);

type Drag =
  | { mode: "create"; day: number; anchorMin: number; x: number; y: number; moved: boolean }
  | {
      mode: "move" | "resize-start" | "resize-end";
      entry: Entry;
      origStart: number;
      origEnd: number | null;
      grabOffsetMin: number;
      x: number;
      y: number;
      moved: boolean;
    };

export function WeekCalendar() {
  const [state, actions] = useContext(AppContext);
  const [preview, setPreview] = createSignal<TimeOverride | null>(null);
  const [ghost, setGhost] = createSignal<{ day: number; startMin: number; endMin: number } | null>(null);
  const [creating, setCreating] = createSignal<{ startMs: number; endMs: number; x: number; y: number } | null>(
    null,
  );

  let colsEl!: HTMLDivElement;
  let stickyEl!: HTMLDivElement;
  /** Latest pointer position during a drag, re-applied while auto-scrolling. */
  let lastPointer: { clientX: number; clientY: number; shiftKey: boolean } | null = null;
  let scrollFrame = 0;
  // Plain variable: drag state must be readable synchronously between events.
  let drag: Drag | null = null;

  const days = createMemo(() => Array.from({ length: 7 }, (_, d) => addDays(state.weekStart, d)));
  const layout = createMemo(() => layoutWeek(state.entries, state.weekStart, actions.now(), preview()));
  const todayIndex = createMemo(() => {
    const i = daysBetween(state.weekStart, localDate(actions.now()));
    return i >= 0 && i < 7 ? i : -1;
  });
  const nowMin = createMemo(() => (actions.now() - localMidnight(localDate(actions.now()))) / MINUTE);
  const weekTotal = createMemo(() => layout().totals.reduce((a, b) => a + b, 0));
  const selected = createMemo(() => state.entries.find((e) => e.id === state.selectedId) ?? null);

  // ---- coordinates ----

  const weekMinToMs = (wm: number) => {
    const d = Math.floor(wm / DAY_MINUTES);
    return localMidnight(addDays(state.weekStart, d)) + (wm - d * DAY_MINUTES) * MINUTE;
  };
  const msToWeekMin = (ms: number) => {
    const date = localDate(ms);
    return daysBetween(state.weekStart, date) * DAY_MINUTES + (ms - localMidnight(date)) / MINUTE;
  };
  function pointer(e: { clientX: number; clientY: number }) {
    const r = colsEl.getBoundingClientRect();
    const day = Math.min(6, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * 7)));
    const min = clampDayMinutes((e.clientY - r.top) / PX);
    return { day, min, wm: day * DAY_MINUTES + min };
  }
  const snap = (m: number, free: boolean) => (free ? Math.round(m) : Math.round(m / SNAP) * SNAP);

  // ---- drag ----

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0 || creating()) return;
    const target = e.target as HTMLElement;
    const block = target.closest<HTMLElement>("[data-entry]");
    const p = pointer(e);

    if (block) {
      const entry = state.entries.find((x) => x.id === Number(block.dataset.entry));
      if (!entry) return;
      const handle = target.closest<HTMLElement>("[data-handle]")?.dataset.handle;
      const origStart = Date.parse(entry.startAt);
      drag = {
        mode: handle === "start" ? "resize-start" : handle === "end" ? "resize-end" : "move",
        entry,
        origStart,
        origEnd: entry.endAt ? Date.parse(entry.endAt) : null,
        grabOffsetMin: p.wm - msToWeekMin(origStart),
        x: e.clientX,
        y: e.clientY,
        moved: false,
      };
    } else {
      drag = { mode: "create", day: p.day, anchorMin: snap(p.min, e.shiftKey), x: e.clientX, y: e.clientY, moved: false };
    }
    colsEl.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  function onPointerMove(e: PointerEvent) {
    if (!drag) return;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_THRESHOLD) return;
      drag.moved = true;
    }
    lastPointer = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
    applyDrag(lastPointer);
    if (!scrollFrame) scrollFrame = requestAnimationFrame(autoScroll);
  }

  /** Scrolls the page while the pointer is near the top (below the pinned headers) or bottom edge. */
  function autoScroll() {
    scrollFrame = 0;
    if (!drag || !lastPointer) return;
    const top = stickyEl.getBoundingClientRect().bottom;
    const y = lastPointer.clientY;
    const depth = y < top + EDGE ? y - (top + EDGE) : y > innerHeight - EDGE ? y - (innerHeight - EDGE) : 0;
    if (depth !== 0) {
      const speed = Math.sign(depth) * Math.ceil(Math.min(Math.abs(depth) / EDGE, 1) * MAX_SCROLL_SPEED);
      const before = scrollY;
      scrollBy(0, speed);
      if (scrollY !== before) applyDrag(lastPointer);
    }
    scrollFrame = requestAnimationFrame(autoScroll);
  }

  function stopAutoScroll() {
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    lastPointer = null;
  }

  function applyDrag(e: { clientX: number; clientY: number; shiftKey: boolean }) {
    if (!drag) return;
    const p = pointer(e);
    const free = e.shiftKey;
    const step = (free ? 1 : SNAP) * MINUTE;

    if (drag.mode === "create") {
      const cur = snap(p.min, free);
      const a = Math.min(drag.anchorMin, cur);
      const b = Math.max(drag.anchorMin, cur);
      setGhost({ day: drag.day, startMin: a, endMin: b });
      return;
    }

    const { entry, origStart, origEnd } = drag;
    const now = Date.now();
    if (drag.mode === "move") {
      let startMs = weekMinToMs(snap(p.wm - drag.grabOffsetMin, free));
      if (origEnd === null) startMs = Math.min(startMs, now);
      setPreview({ id: entry.id, startMs, endMs: origEnd === null ? null : startMs + (origEnd - origStart) });
    } else if (drag.mode === "resize-start") {
      const end = origEnd ?? now;
      const startMs = Math.min(weekMinToMs(snap(p.wm, free)), end - step);
      setPreview({ id: entry.id, startMs, endMs: origEnd });
    } else {
      const endMs = Math.max(weekMinToMs(snap(p.wm, free)), origStart + step);
      setPreview({ id: entry.id, startMs: origStart, endMs });
    }
  }

  async function onPointerUp(e: PointerEvent) {
    const d = drag;
    drag = null;
    stopAutoScroll();
    if (colsEl.hasPointerCapture(e.pointerId)) colsEl.releasePointerCapture(e.pointerId);
    if (!d) return;

    if (d.mode === "create") {
      const g = ghost();
      if (!d.moved || !g || g.endMin - g.startMin < 1) {
        setGhost(null);
        actions.select(null);
        return;
      }
      const date = addDays(state.weekStart, g.day);
      setCreating({
        startMs: localMidnight(date) + g.startMin * MINUTE,
        endMs: localMidnight(date) + g.endMin * MINUTE,
        x: e.clientX,
        y: e.clientY,
      });
      return;
    }

    if (!d.moved) {
      actions.select(d.entry.id);
      return;
    }
    const p = preview();
    if (!p) return;
    const patch: { startAt?: string; endAt?: string } = {};
    if (p.startMs !== d.origStart) patch.startAt = new Date(p.startMs).toISOString();
    if (p.endMs !== null && p.endMs !== d.origEnd) patch.endAt = new Date(p.endMs).toISOString();
    await actions.updateEntry(d.entry, patch);
    setPreview(null);
  }

  function cancelDrag() {
    drag = null;
    stopAutoScroll();
    setPreview(null);
    setGhost(null);
  }

  function closeCreate() {
    setCreating(null);
    setGhost(null);
  }

  // ---- keyboard, scroll ----

  onSettled(() => {
    // The page scrolls; the pinned headers end where the grid starts, so this puts 07:00 just below them.
    window.scrollTo({ top: 7 * 60 * PX - 16 });
    // The calendar remounts when switching views; pick up changes made elsewhere.
    actions.reloadWeek(untrack(() => state.weekStart));

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.closest("input, textarea, select, [contenteditable]") !== null;
      if (e.key === "Escape") {
        if (drag) cancelDrag();
        else if (creating()) closeCreate();
        else if (!typing) actions.select(null);
        return;
      }
      if (typing || document.querySelector(".modal-backdrop")) return;
      if ((e.key === "Delete" || e.key === "Backspace") && selected()) {
        e.preventDefault();
        void actions.deleteEntry(selected()!);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void actions.undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div class={["calendar-layout", { "with-panel": !!selected() }]}>
      <section class="calendar">
        <div class="cal-sticky" ref={(el) => (stickyEl = el)}>
          <header class="cal-nav">
            <button onClick={() => actions.setWeek(addDays(state.weekStart, -7))} title="Previous week">
              ‹
            </button>
            <button onClick={() => actions.setWeek(weekStartOf(todayLocal()))}>Today</button>
            <button onClick={() => actions.setWeek(addDays(state.weekStart, 7))} title="Next week">
              ›
            </button>
            <h2>{fmtWeekRange(state.weekStart)}</h2>
            <span class="week-total">Week total {fmtDuration(weekTotal())}</span>
          </header>

          <div class="cal-head">
            <div class="gutter" />
            <For each={days()}>
              {(date, i) => (
                <div class={["day-head", { today: i() === todayIndex() }]}>
                  <span class="day-name">{fmtDayHeader(date)}</span>
                  <span class="day-total">{fmtDuration(layout().totals[i()] ?? 0)}</span>
                </div>
              )}
            </For>
          </div>
        </div>

        <div class="cal-body" style={{ height: `${DAY_MINUTES * PX}px` }}>
          <div class="gutter">
            <For each={HOURS}>
              {(h) => (
                <div class="hour-label" style={{ top: `${h * 60 * PX}px` }}>
                  {h === 0 ? "" : `${String(h).padStart(2, "0")}:00`}
                </div>
              )}
            </For>
          </div>
          <div
            class="cols"
            ref={(el) => (colsEl = el)}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={cancelDrag}
          >
            <For each={days()}>
              {(_, i) => <div class={["col", { today: i() === todayIndex() }]} style={{ left: `${(i() * 100) / 7}%` }} />}
            </For>

            <Show when={todayIndex() >= 0}>
              <div
                class="now-line"
                style={{ left: `${(todayIndex() * 100) / 7}%`, top: `${nowMin() * PX}px` }}
              />
            </Show>

            <For each={layout().segments} keyed={(s: Segment) => s.key}>
              {(s) => <Block seg={s()} selected={s().entry.id === state.selectedId} dragging={preview()?.id === s().entry.id} />}
            </For>

            <Show when={ghost()}>
              {(g) => (
                <div
                  class="ghost"
                  style={{
                    left: `calc(${(g().day * 100) / 7}% + 2px)`,
                    top: `${g().startMin * PX}px`,
                    height: `${Math.max(g().endMin - g().startMin, 1) * PX}px`,
                  }}
                >
                  {fmtDuration((g().endMin - g().startMin) * MINUTE)}
                </div>
              )}
            </Show>
          </div>
        </div>
      </section>

      <Show when={selected()} keyed>
        {(entry) => <EditPanel entry={entry} />}
      </Show>

      <Show when={creating()}>
        {(c) => (
          <Portal mount={document.body}>
            <div class="popover-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeCreate()}>
              <div
                class="popover"
                style={{
                  left: `${Math.min(c().x, window.innerWidth - 340)}px`,
                  top: `${Math.min(c().y, window.innerHeight - 380)}px`,
                }}
              >
                <div class="popover-title">
                  {fmtTime(c().startMs)}–{fmtTime(c().endMs)} · {fmtDuration(c().endMs - c().startMs)}
                </div>
                <TicketPicker
                  value={null}
                  inline
                  autofocus
                  onCancel={closeCreate}
                  onSelect={async (t) => {
                    const { startMs, endMs } = c();
                    closeCreate();
                    const created = await actions.createEntry({
                      ticketId: t.id,
                      startAt: new Date(startMs).toISOString(),
                      endAt: new Date(endMs).toISOString(),
                    });
                    if (created) actions.select(created.id);
                  }}
                />
              </div>
            </div>
          </Portal>
        )}
      </Show>
    </div>
  );
}

function Block(props: { seg: Segment; selected: boolean; dragging: boolean }) {
  const height = () => Math.max(props.seg.endMin - props.seg.startMin, 12) * PX;
  const e = () => props.seg.entry;
  return (
    <div
      class={[
        "block",
        {
          posted: !!e().postedAt,
          running: props.seg.running,
          overlap: props.seg.overlap,
          selected: props.selected,
          dragging: props.dragging,
          compact: height() < 34,
        },
      ]}
      data-entry={e().id}
      style={{
        "--h": ticketHue(e().ticketId),
        top: `${props.seg.startMin * PX}px`,
        height: `${height()}px`,
        left: `calc(${((props.seg.day + props.seg.lane / props.seg.lanes) * 100) / 7}% + 2px)`,
        width: `calc(${100 / 7 / props.seg.lanes}% - 4px)`,
      }}
      title={`${e().ticket.key} · ${e().ticket.title}${e().note ? `\n${e().note}` : ""}${
        props.seg.overlap ? "\n⚠ Overlaps another entry" : ""
      }`}
    >
      <Show when={props.seg.isFirst}>
        <div class="handle top" data-handle="start" />
      </Show>
      <div class="block-body">
        <div class="block-title">
          <Show when={e().postedAt}>
            <LockIcon />
          </Show>
          <Show when={props.seg.running}>
            <span class="pulse" />
          </Show>
          <strong>{e().ticket.key}</strong> <span class="block-ticket-title">{e().ticket.title}</span>
        </div>
        <Show when={height() >= 34}>
          <div class="block-time">
            {fmtMinutes(props.seg.startMin)}–{props.seg.running ? "now" : fmtMinutes(props.seg.endMin)}
          </div>
        </Show>
      </div>
      <Show when={props.seg.isLast && !props.seg.running}>
        <div class="handle bottom" data-handle="end" />
      </Show>
    </div>
  );
}

function fmtMinutes(m: number): string {
  const r = Math.round(m);
  return `${String(Math.floor(r / 60) % 24).padStart(2, "0")}:${String(r % 60).padStart(2, "0")}`;
}

export function LockIcon() {
  return (
    <svg class="lock" viewBox="0 0 16 16" width="11" height="11" aria-label="Posted">
      <path
        fill="currentColor"
        d="M4 7V5a4 4 0 1 1 8 0v2h.5A1.5 1.5 0 0 1 14 8.5v5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 13.5v-5A1.5 1.5 0 0 1 3.5 7H4Zm2 0h4V5a2 2 0 1 0-4 0v2Z"
      />
    </svg>
  );
}
