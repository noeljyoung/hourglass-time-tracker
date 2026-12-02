/**
 * Display-zone helpers. Everything is shown in the server's time zone (set with
 * setTimeZone before rendering), whatever the browser's zone. Local dates are
 * `YYYY-MM-DD`. Mirrors server/src/time.ts.
 */

export let TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const MINUTE = 60_000;
export const DAY_MINUTES = 1440;

const makePartsFmt = (timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
let partsFmt = makePartsFmt(TIME_ZONE);

/** Switches the display zone. Call before rendering; nothing re-renders on change. */
export function setTimeZone(timeZone: string) {
  partsFmt = makePartsFmt(timeZone);
  TIME_ZONE = timeZone;
}

function localParts(ms: number) {
  const p: Record<string, number> = {};
  for (const { type, value } of partsFmt.formatToParts(ms)) {
    if (type !== "literal") p[type] = Number(value);
  }
  return p as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

function offsetAt(ms: number): number {
  const p = localParts(ms);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function localDate(ms: number): string {
  const p = localParts(ms);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export function localMidnight(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - offsetAt(guess);
  const corrected = offsetAt(t);
  if (corrected !== offsetAt(guess)) t = guess - corrected;
  return t;
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function daysBetween(a: string, b: string): number {
  const toUtc = (s: string) => {
    const [y, m, d] = s.split("-").map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}

export const todayLocal = () => localDate(Date.now());

/** Monday of the week containing `date`. */
export function weekStartOf(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return addDays(date, -((dow + 6) % 7));
}

/** Local "HH:MM" of an instant. */
export function fmtTime(ms: number): string {
  const p = localParts(ms);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** Instant for a local date plus "HH:MM". */
export function atLocalTime(date: string, hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return localMidnight(date) + (h * 60 + m) * MINUTE;
}

/** "3:43" (hours:minutes), from milliseconds. */
export function fmtDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / MINUTE));
  return `${Math.floor(total / 60)}:${pad(total % 60)}`;
}

/** "1:02:03" with seconds, for the live timer. */
export function fmtElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" });
const rangeFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const asUtcDate = (date: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
};

/** "Mon 1" */
export const fmtDayHeader = (date: string) => dayFmt.format(asUtcDate(date));

/** "30 Nov – 6 Dec 2026" */
export const fmtWeekRange = (start: string) =>
  rangeFmt.formatRange(asUtcDate(start), asUtcDate(addDays(start, 6)));

export const fmtDate = (date: string) => rangeFmt.format(asUtcDate(date));
