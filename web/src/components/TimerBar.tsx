import { createMemo, createSignal, onSettled, Show, useContext } from "solid-js";
import type { Ticket } from "../api";
import { AppContext } from "../state";
import { fmtElapsed } from "../time";
import { TicketPicker, ticketHue } from "./TicketPicker";

export function TimerBar() {
  const [state, actions] = useContext(AppContext);
  const [picked, setPicked] = createSignal<Ticket | null>(null);
  let busy = false;

  // The explicit choice, else the running ticket, else the last one tracked.
  const chosen = createMemo(() => picked() ?? state.running?.ticket ?? state.lastTicket ?? null);
  const isSwitch = createMemo(
    () => !!state.running && !!picked() && picked()!.id !== state.running.ticketId,
  );

  async function start() {
    const t = chosen();
    if (!t || busy) return;
    busy = true;
    try {
      await actions.startTimer(t.id, state.weekStart);
      setPicked(null);
    } finally {
      busy = false;
    }
  }

  async function stop() {
    if (busy) return;
    busy = true;
    try {
      await actions.stopTimer(state.weekStart);
    } finally {
      busy = false;
    }
  }

  /** Alt+T: stop the running timer, or start / switch to the chosen ticket. */
  function toggle() {
    if (state.running && !isSwitch()) void stop();
    else if (chosen()) void start();
    else actions.toast("Pick a ticket to start the timer");
  }

  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      // e.code so it works with any layout and with macOS Option producing "†".
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyT") {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div class="timer-bar">
      <div class="timer-picker">
        <TicketPicker
          value={chosen()}
          onSelect={(t) => setPicked(t)}
          placeholder="What are you working on?"
        />
      </div>
      <Show when={state.running && !isSwitch()} fallback={
        <button class="primary start" disabled={!chosen()} onClick={start} title="Start timer (Alt+T)">
          {isSwitch() ? "Switch" : "Start"}
        </button>
      }>
        <button class="danger stop" onClick={stop} title="Stop timer (Alt+T)">
          Stop
        </button>
      </Show>
      <Show when={state.running}>
        {(r) => (
          <div class="timer-running" onClick={() => actions.select(r().id)} title="Open running entry">
            <span class="ticket-swatch" style={{ "--h": ticketHue(r().ticketId) }} />
            <span class="ticket-key">{r().ticket.key}</span>
            <span class="elapsed">{fmtElapsed(actions.now() - Date.parse(r().startAt))}</span>
          </div>
        )}
      </Show>
    </div>
  );
}
