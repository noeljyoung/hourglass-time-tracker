import type { Entry } from "./api";
import { addDays, DAY_MINUTES, localMidnight, MINUTE } from "./time";

export interface Segment {
  /** Stable key: entry id + day index. */
  key: string;
  entry: Entry;
  day: number;
  startMin: number;
  endMin: number;
  /** The segment holds the entry's real start / end (false when split at midnight). */
  isFirst: boolean;
  isLast: boolean;
  running: boolean;
  lane: number;
  lanes: number;
  overlap: boolean;
}

export interface TimeOverride {
  id: number;
  startMs: number;
  /** null keeps the entry running. */
  endMs: number | null;
}

export interface WeekLayout {
  segments: Segment[];
  /** Total tracked milliseconds per day (0..6). */
  totals: number[];
}

/** Places entries on the 7 day columns, split at local midnight, with overlap lanes. */
export function layoutWeek(
  entries: readonly Entry[],
  weekStart: string,
  nowMs: number,
  override: TimeOverride | null,
): WeekLayout {
  const bounds = Array.from({ length: 8 }, (_, d) => localMidnight(addDays(weekStart, d)));
  const perDay: Omit<Segment, "lane" | "lanes" | "overlap">[][] = Array.from({ length: 7 }, () => []);
  const totals = Array<number>(7).fill(0);

  for (const entry of entries) {
    const o = override?.id === entry.id ? override : null;
    const start = o ? o.startMs : Date.parse(entry.startAt);
    const endRaw = o ? o.endMs : entry.endAt ? Date.parse(entry.endAt) : null;
    const running = endRaw === null;
    const end = running ? Math.max(nowMs, start) : endRaw;

    for (let d = 0; d < 7; d++) {
      const ds = bounds[d]!;
      const de = bounds[d + 1]!;
      const touches = start < de && (end > ds || (end === start && start >= ds));
      if (!touches) continue;
      const s = Math.max(start, ds);
      const e = Math.min(end, de);
      totals[d]! += e - s;
      perDay[d]!.push({
        key: `${entry.id}:${d}`,
        entry,
        day: d,
        startMin: (s - ds) / MINUTE,
        endMin: (e - ds) / MINUTE,
        isFirst: start >= ds,
        isLast: end <= de,
        running,
      });
    }
  }

  const segments: Segment[] = [];
  for (const day of perDay) segments.push(...assignLanes(day));
  return { segments, totals };
}

/** Greedy lane assignment within clusters of overlapping segments. */
function assignLanes(segs: Omit<Segment, "lane" | "lanes" | "overlap">[]): Segment[] {
  const sorted = [...segs].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const out: Segment[] = [];
  let cluster: Segment[] = [];
  let clusterEnd = -Infinity;
  let laneEnds: number[] = [];

  const close = () => {
    const lanes = laneEnds.length;
    for (const s of cluster) {
      s.lanes = lanes;
      s.overlap = lanes > 1;
    }
    out.push(...cluster);
    cluster = [];
    laneEnds = [];
  };

  for (const seg of sorted) {
    // Give zero-length segments (a timer that just started) a visible extent.
    const end = Math.max(seg.endMin, seg.startMin + 1);
    if (seg.startMin >= clusterEnd && cluster.length) close();
    let lane = laneEnds.findIndex((e) => e <= seg.startMin);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(end);
    } else laneEnds[lane] = end;
    const s: Segment = { ...seg, lane, lanes: 1, overlap: false };
    cluster.push(s);
    clusterEnd = cluster.length === 1 ? end : Math.max(clusterEnd, end);
  }
  if (cluster.length) close();
  return out;
}

export const clampDayMinutes = (m: number) => Math.min(Math.max(m, 0), DAY_MINUTES);
