import { createEffect, createSignal, Match, onSettled, Show, Switch, untrack } from "solid-js";
import { TimerBar } from "./components/TimerBar";
import { LogsView } from "./components/LogsView";
import { SettingsView } from "./components/SettingsView";
import { WeekCalendar } from "./components/WeekCalendar";
import { AppContext, createAppState } from "./state";
import { fmtElapsed } from "./time";
import { Logo, LOGO_IDLE, LOGO_TRACKING, logoDataUrl } from "./components/Logo";

type View = "calendar" | "logs" | "settings";

export function App() {
  const app = createAppState();
  const [state, actions] = app;
  const [view, setView] = createSignal<View>("calendar");

  onSettled(() => {
    void actions.loadAll(untrack(() => state.weekStart));
    const tick = setInterval(actions.tick, 1000);
    return () => clearInterval(tick);
  });

  // While a timer runs, show it in the browser tab ("0:12:34 REQ-123 · Hourglass")
  // and turn the favicon orange; otherwise the favicon is grey.
  createEffect(
    () => {
      const r = state.running;
      return r ? `${fmtElapsed(actions.now() - Date.parse(r.startAt))} ${r.ticket.key} · Hourglass` : "Hourglass";
    },
    (title) => {
      document.title = title;
    },
  );
  createEffect(
    () => !!state.running,
    (tracking) => {
      const link = document.querySelector<HTMLLinkElement>("link[rel=icon]");
      if (link) link.href = logoDataUrl(tracking ? LOGO_TRACKING : LOGO_IDLE);
    },
  );

  // Pinned calendar headers sit just below the top bar, whose height varies with wrapping.
  let topbarEl!: HTMLElement;
  onSettled(() => {
    const ro = new ResizeObserver(() =>
      document.documentElement.style.setProperty("--topbar-h", `${topbarEl.offsetHeight}px`),
    );
    ro.observe(topbarEl);
    return () => ro.disconnect();
  });

  return (
    <AppContext value={app}>
      <div class={["app", { "page-scroll": view() === "calendar" }]}>
        <header class="topbar" ref={(el) => (topbarEl = el)}>
          <h1>
            <Logo tracking={!!state.running} />
            Hourglass
          </h1>
          <nav>
            <button class={{ active: view() === "calendar" }} onClick={() => setView("calendar")}>
              Calendar
            </button>
            <button class={{ active: view() === "logs" }} onClick={() => setView("logs")}>
              Logs
            </button>
            <button class={{ active: view() === "settings" }} onClick={() => setView("settings")}>
              Settings
            </button>
          </nav>
          <TimerBar />
        </header>
        <main>
          <Switch>
            <Match when={view() === "calendar"}>
              <WeekCalendar />
            </Match>
            <Match when={view() === "logs"}>
              <LogsView />
            </Match>
            <Match when={view() === "settings"}>
              <SettingsView />
            </Match>
          </Switch>
        </main>
        <Show when={state.toast}>
          <div class="toast" role="alert">
            {state.toast}
          </div>
        </Show>
      </div>
    </AppContext>
  );
}
