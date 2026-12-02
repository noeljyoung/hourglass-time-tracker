import { render } from "@solidjs/web";
import { App } from "./App";
import { setTimeZone } from "./time";
import "./styles.css";

// Show times in the server's zone, so the calendar matches what the server aggregates.
try {
  const res = await fetch("/api/config");
  if (res.ok) setTimeZone(((await res.json()) as { timeZone: string }).timeZone);
} catch {
  // Server unreachable: keep the browser's zone; the app shows its own errors.
}

render(() => <App />, document.getElementById("root")!);
