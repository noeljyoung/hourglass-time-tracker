import { describe, expect, it } from "vitest";
import { addDays, localDate, localMidnight, roundUpHours, splitByLocalDay } from "../src/time.js";

const H = 3_600_000;
const M = 60_000;

describe("time zone helpers (Europe/Madrid)", () => {
  it("localDate uses Madrid time", () => {
    // 23:30 UTC on Dec 1 is 00:30 on Dec 2 in Madrid (UTC+1).
    expect(localDate(Date.parse("2026-12-01T23:30:00Z"))).toBe("2026-12-02");
    expect(localDate(Date.parse("2026-12-01T22:59:00Z"))).toBe("2026-12-01");
  });

  it("localMidnight handles winter and summer offsets", () => {
    expect(new Date(localMidnight("2026-12-01")).toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(new Date(localMidnight("2026-07-01")).toISOString()).toBe("2026-06-30T22:00:00.000Z");
  });

  it("DST days are 23 and 25 hours long", () => {
    expect(localMidnight("2026-03-30") - localMidnight("2026-03-29")).toBe(23 * H);
    expect(localMidnight("2026-10-26") - localMidnight("2026-10-25")).toBe(25 * H);
  });

  it("addDays crosses month and year", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("splitByLocalDay splits at local midnight", () => {
    // 23:30 → 01:00 local on Dec 1/2.
    const segs = splitByLocalDay(Date.parse("2026-12-01T22:30:00Z"), Date.parse("2026-12-02T00:00:00Z"));
    expect(segs).toEqual([
      { date: "2026-12-01", ms: 30 * M },
      { date: "2026-12-02", ms: 60 * M },
    ]);
  });

  it("splitByLocalDay keeps same-day ranges whole", () => {
    expect(splitByLocalDay(Date.parse("2026-12-01T08:00:00Z"), Date.parse("2026-12-01T09:00:00Z"))).toEqual([
      { date: "2026-12-01", ms: H },
    ]);
  });

  it("roundUpHours rounds up to the step", () => {
    expect(roundUpHours((3 * 60 + 43) * M, 15)).toBe(3.75);
    expect(roundUpHours(60 * M, 15)).toBe(1);
    expect(roundUpHours(61 * M, 15)).toBe(1.25);
    expect(roundUpHours(1 * M, 15)).toBe(0.25);
    expect(roundUpHours(0, 15)).toBe(0);
    // Sub-minute remainders are rounded to the nearest minute first.
    expect(roundUpHours(60 * M + 20_000, 15)).toBe(1);
    expect(roundUpHours(50 * M, 30)).toBe(1);
  });
});
