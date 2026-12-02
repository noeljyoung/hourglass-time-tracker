/**
 * Time zone helpers. Instants are stored as UTC ISO strings; "local" means the
 * display time zone. Local dates are `YYYY-MM-DD` strings.
 */

/** The display time zone: the process zone, set with the TZ environment variable (e.g. TZ=Europe/Madrid). */
export const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

const MINUTE = 60_000;
const DAY = 86_400_000;

const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function localParts(ms: number) {
  const p: Record<string, number> = {};
  for (const { type, value } of fmt.formatToParts(ms)) {
    if (type !== "literal") p[type] = Number(value);
  }
  return p as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

/** Offset of the local zone from UTC at instant `ms`, in milliseconds. */
function offsetAt(ms: number): number {
  const p = localParts(ms);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Local calendar date of an instant. */
export function localDate(ms: number): string {
  const p = localParts(ms);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** UTC instant (ms) of 00:00 local time on the given local date. */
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
  return new Date(Date.UTC(y, m - 1, d) + n * DAY).toISOString().slice(0, 10);
}

/** UTC bounds [start, end) covering local dates `from`..`to` inclusive. */
export function localRange(from: string, to: string): { startMs: number; endMs: number } {
  return { startMs: localMidnight(from), endMs: localMidnight(addDays(to, 1)) };
}

/** Splits [startMs, endMs) at local midnights. */
export function splitByLocalDay(startMs: number, endMs: number): { date: string; ms: number }[] {
  const out: { date: string; ms: number }[] = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const date = localDate(cursor);
    const next = Math.min(endMs, localMidnight(addDays(date, 1)));
    out.push({ date, ms: next - cursor });
    cursor = next;
  }
  return out;
}

/** Rounds a duration up to the next `step` minutes; returns decimal hours. */
export function roundUpHours(ms: number, stepMinutes: number): number {
  const minutes = Math.round(ms / MINUTE);
  if (minutes <= 0) return 0;
  const rounded = Math.ceil(minutes / stepMinutes) * stepMinutes;
  return Math.round((rounded / 60) * 100) / 100;
}

export function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}
