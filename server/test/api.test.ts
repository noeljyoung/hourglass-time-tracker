import { describe, expect, it } from "vitest";
import { DEFAULT_POSTING_INSTRUCTIONS } from "../src/services/settings.js";
import { setupApp } from "./helpers.js";

// Dec 2026: Madrid is UTC+1, so 09:00 local = 08:00Z.

describe("tickets", () => {
  it("creates, lists, searches, updates and archives", async () => {
    const t = setupApp();
    const res = await t.http
      .post("/api/tickets")
      .send({
        key: " req-123 ",
        title: "Sweep slow queries",
        notionUrl: "https://www.notion.so/acme/Sweep-0123456789abcdef0123456789abcdef?pvs=4",
        defaultBillingType: "Development",
        defaultProject: "Performance",
      })
      .expect(201);
    expect(res.body).toMatchObject({
      key: "REQ-123",
      notionPageId: "01234567-89ab-cdef-0123-456789abcdef",
      defaultBillingType: "Development",
      archived: false,
    });
    await t.ticket("OPS-7");

    expect((await t.http.get("/api/tickets?search=slow")).body).toHaveLength(1);
    expect((await t.http.get("/api/tickets?search=ops")).body[0].key).toBe("OPS-7");

    await t.http.patch(`/api/tickets/${res.body.id}`).send({ archived: true }).expect(200);
    expect((await t.http.get("/api/tickets")).body.map((x: { key: string }) => x.key)).toEqual(["OPS-7"]);
    expect((await t.http.get("/api/tickets?archived=true")).body).toHaveLength(1);
    expect((await t.http.get("/api/tickets?archived=all")).body).toHaveLength(2);
  });

  it("rejects duplicates and missing fields", async () => {
    const t = setupApp();
    await t.ticket("REQ-1");
    const dup = await t.http
      .post("/api/tickets")
      .send({ key: "req-1", title: "x", notionUrl: "0123456789abcdef0123456789abcdef" });
    expect(dup.status).toBe(409);
    const missing = await t.http.post("/api/tickets").send({ key: "REQ-3" });
    expect(missing.status).toBe(400);
  });

  it("saves any URL as given, with the page ID only when the URL has one", async () => {
    const t = setupApp();
    const url = "https://www.notion.so/acme/Requirements-board?v=1&pvs=4";
    const res = await t.http
      .post("/api/tickets")
      .send({ key: "REQ-2", title: "x", notionUrl: url })
      .expect(201);
    expect(res.body).toMatchObject({ notionUrl: url, notionPageId: null });

    const patched = await t.http
      .patch(`/api/tickets/${res.body.id}`)
      .send({ notionUrl: "https://www.notion.so/acme/X-0123456789abcdef0123456789abcdef" })
      .expect(200);
    expect(patched.body.notionPageId).toBe("01234567-89ab-cdef-0123-456789abcdef");
  });

  it("saves a ticket without a Notion URL, and can clear it later", async () => {
    const t = setupApp();
    const none = await t.http.post("/api/tickets").send({ key: "REQ-4", title: "x" }).expect(201);
    expect(none.body).toMatchObject({ notionUrl: null, notionPageId: null });
    const blank = await t.http
      .post("/api/tickets")
      .send({ key: "REQ-5", title: "x", notionUrl: "  " })
      .expect(201);
    expect(blank.body).toMatchObject({ notionUrl: null, notionPageId: null });

    const withUrl = await t.ticket("REQ-6");
    const cleared = await t.http
      .patch(`/api/tickets/${withUrl.id}`)
      .send({ notionUrl: null })
      .expect(200);
    expect(cleared.body).toMatchObject({ notionUrl: null, notionPageId: null });
  });
});

describe("entries", () => {
  it("creates and filters by local date range, ticket and posted", async () => {
    const t = setupApp();
    const a = await t.ticket("REQ-1");
    const b = await t.ticket("REQ-2");
    await t.entry(a.id, "2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z");
    // 23:30 local Dec 1 → 00:30 local Dec 2
    await t.entry(b.id, "2026-12-01T22:30:00Z", "2026-12-01T23:30:00Z");
    await t.entry(a.id, "2026-12-03T08:00:00Z", "2026-12-03T09:00:00Z");

    const day1 = (await t.http.get("/api/entries?from=2026-12-01&to=2026-12-01")).body;
    expect(day1).toHaveLength(2);
    const day2 = (await t.http.get("/api/entries?from=2026-12-02&to=2026-12-02")).body;
    expect(day2).toHaveLength(1);
    expect(day2[0].ticket.key).toBe("REQ-2");

    expect((await t.http.get("/api/entries?ticket=REQ-1")).body).toHaveLength(2);
    expect((await t.http.get(`/api/entries?ticket=${b.id}`)).body).toHaveLength(1);
    expect((await t.http.get("/api/entries?ticket=NOPE-1")).body).toHaveLength(0);
    expect((await t.http.get("/api/entries?posted=true")).body).toHaveLength(0);
    expect((await t.http.get("/api/entries?posted=false")).body).toHaveLength(3);
  });

  it("validates times and tickets", async () => {
    const t = setupApp();
    const a = await t.ticket();
    await t.http
      .post("/api/entries")
      .send({ ticketId: a.id, startAt: "2026-12-01T09:00:00Z", endAt: "2026-12-01T08:00:00Z" })
      .expect(400);
    await t.http
      .post("/api/entries")
      .send({ ticketId: 999, startAt: "2026-12-01T08:00:00Z", endAt: "2026-12-01T09:00:00Z" })
      .expect(404);
    await t.http
      .post("/api/entries")
      .send({ ticketId: a.id, startAt: "yesterday", endAt: "2026-12-01T09:00:00Z" })
      .expect(400);
  });

  it("normalizes offsets to UTC and resolves the effective billing type", async () => {
    const t = setupApp();
    const a = await t.ticket("REQ-1", { defaultBillingType: "Development" });
    const e = await t.http
      .post("/api/entries")
      .send({ ticketId: a.id, startAt: "2026-12-01T09:00:00+01:00", endAt: "2026-12-01T10:00:00+01:00" })
      .expect(201);
    expect(e.body.startAt).toBe("2026-12-01T08:00:00.000Z");
    expect(e.body.effectiveBillingType).toBe("Development");
    const p = await t.http.patch(`/api/entries/${e.body.id}`).send({ billingType: "Support" }).expect(200);
    expect(p.body.effectiveBillingType).toBe("Support");
    const cleared = await t.http.patch(`/api/entries/${e.body.id}`).send({ billingType: null }).expect(200);
    expect(cleared.body.effectiveBillingType).toBe("Development");
  });

  it("requires confirmation to edit or delete posted entries and then unposts", async () => {
    const t = setupApp();
    const a = await t.ticket();
    const e = await t.entry(a.id, "2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z");
    await t.http
      .post("/api/entries/mark-posted")
      .send({ entryIds: [e.id], posted: true, notionWorklogUrl: "https://notion.so/wl" })
      .expect(200);

    await t.http.patch(`/api/entries/${e.id}`).send({ note: "x" }).expect(409);
    // A no-op patch does not need confirmation.
    await t.http.patch(`/api/entries/${e.id}`).send({ startAt: "2026-12-01T08:00:00Z" }).expect(200);

    const edited = await t.http
      .patch(`/api/entries/${e.id}`)
      .send({ note: "x", confirmUnpost: true })
      .expect(200);
    expect(edited.body).toMatchObject({ note: "x", postedAt: null, notionWorklogUrl: null });

    await t.http
      .post("/api/entries/mark-posted")
      .send({ entryIds: [e.id], posted: true })
      .expect(200);
    await t.http.delete(`/api/entries/${e.id}`).expect(409);
    await t.http.delete(`/api/entries/${e.id}?confirmUnpost=true`).expect(200);
    await t.http.patch(`/api/entries/${e.id}`).send({ note: "y" }).expect(404);
  });

  it("can restore a deleted posted entry (undo)", async () => {
    const t = setupApp();
    const a = await t.ticket();
    const e = await t.entry(a.id, "2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z", {
      postedAt: "2026-12-01T12:00:00Z",
      notionWorklogUrl: "https://notion.so/wl",
    });
    const got = (await t.http.get("/api/entries")).body[0];
    expect(got).toMatchObject({ id: e.id, postedAt: "2026-12-01T12:00:00.000Z", notionWorklogUrl: "https://notion.so/wl" });
  });

  it("mark-posted unmarks and rejects running entries", async () => {
    const t = setupApp("2026-12-01T10:00:00Z");
    const a = await t.ticket();
    const e = await t.entry(a.id, "2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z");
    await t.http.post("/api/entries/mark-posted").send({ entryIds: [e.id], posted: true }).expect(200);
    const un = await t.http.post("/api/entries/mark-posted").send({ entryIds: [e.id], posted: false });
    expect(un.body[0]).toMatchObject({ postedAt: null, notionWorklogUrl: null });

    const started = (await t.http.post("/api/timer/start").send({ ticketId: a.id })).body;
    await t.http
      .post("/api/entries/mark-posted")
      .send({ entryIds: [started.entry.id], posted: true })
      .expect(400);
    await t.http.post("/api/entries/mark-posted").send({ entryIds: [999], posted: true }).expect(404);
  });
});

describe("timer", () => {
  it("starts, switches tickets (stopping the previous) and stops", async () => {
    const t = setupApp("2026-12-01T08:00:00Z");
    const a = await t.ticket("REQ-1");
    const b = await t.ticket("REQ-2");

    expect((await t.http.get("/api/timer")).body).toEqual({ running: null, lastTicket: null });

    const s1 = (await t.http.post("/api/timer/start").send({ ticketId: a.id }).expect(200)).body;
    expect(s1.entry).toMatchObject({ ticketId: a.id, startAt: "2026-12-01T08:00:00.000Z", endAt: null });
    expect(s1.stopped).toBeNull();

    // Starting the same ticket again is a no-op.
    t.setNow("2026-12-01T08:10:00Z");
    const same = (await t.http.post("/api/timer/start").send({ ticketKey: "req-1" })).body;
    expect(same.entry.id).toBe(s1.entry.id);

    t.setNow("2026-12-01T08:30:00Z");
    const s2 = (await t.http.post("/api/timer/start").send({ ticketKey: "REQ-2" })).body;
    expect(s2.stopped).toMatchObject({ id: s1.entry.id, endAt: "2026-12-01T08:30:00.000Z" });
    expect(s2.entry).toMatchObject({ ticketId: b.id, endAt: null });
    expect((await t.http.get("/api/timer")).body.running.id).toBe(s2.entry.id);

    t.setNow("2026-12-01T09:00:00Z");
    const stop = (await t.http.post("/api/timer/stop")).body;
    expect(stop.stopped).toMatchObject({ id: s2.entry.id, endAt: "2026-12-01T09:00:00.000Z" });
    expect((await t.http.post("/api/timer/stop")).body).toEqual({ stopped: null });
    // The last finished entry was REQ-2.
    expect((await t.http.get("/api/timer")).body.lastTicket).toMatchObject({ id: b.id, key: "REQ-2" });
    // An entry planned in the future does not count as "last tracked".
    await t.entry(a.id, "2026-12-04T08:00:00Z", "2026-12-04T09:00:00Z");
    expect((await t.http.get("/api/timer")).body.lastTicket).toMatchObject({ key: "REQ-2" });
  });

  it("lets the running entry's start be edited, but not into the future", async () => {
    const t = setupApp("2026-12-01T10:00:00Z");
    const a = await t.ticket();
    const s = (await t.http.post("/api/timer/start").send({ ticketId: a.id })).body;
    const moved = await t.http
      .patch(`/api/entries/${s.entry.id}`)
      .send({ startAt: "2026-12-01T09:15:00Z" })
      .expect(200);
    expect(moved.body).toMatchObject({ startAt: "2026-12-01T09:15:00.000Z", endAt: null });
    await t.http.patch(`/api/entries/${s.entry.id}`).send({ startAt: "2026-12-01T11:00:00Z" }).expect(400);
    // Setting endAt stops it.
    const stopped = await t.http
      .patch(`/api/entries/${s.entry.id}`)
      .send({ endAt: "2026-12-01T09:45:00Z" })
      .expect(200);
    expect(stopped.body.endAt).toBe("2026-12-01T09:45:00.000Z");
    expect((await t.http.get("/api/timer")).body.running).toBeNull();
  });

  it("starts a timer with a billing type, switching when only the billing type differs", async () => {
    const t = setupApp("2026-12-01T08:00:00Z");
    const a = await t.ticket();
    const s1 = (await t.http.post("/api/timer/start").send({ ticketId: a.id, billingType: "Meeting" }).expect(200))
      .body;
    expect(s1.entry).toMatchObject({ ticketId: a.id, billingType: "Meeting", endAt: null });

    // Same ticket and billing type: no-op. Same ticket without a billing type: no-op too.
    t.setNow("2026-12-01T08:10:00Z");
    expect((await t.http.post("/api/timer/start").send({ ticketId: a.id, billingType: "Meeting" })).body.entry.id).toBe(
      s1.entry.id,
    );
    expect((await t.http.post("/api/timer/start").send({ ticketId: a.id })).body.entry.id).toBe(s1.entry.id);

    // Same ticket, another billing type: stops the running entry and starts a new one.
    t.setNow("2026-12-01T08:20:00Z");
    const s2 = (await t.http.post("/api/timer/start").send({ ticketId: a.id, billingType: null })).body;
    expect(s2.stopped).toMatchObject({ id: s1.entry.id, endAt: "2026-12-01T08:20:00.000Z" });
    expect(s2.entry).toMatchObject({ ticketId: a.id, billingType: null, endAt: null });
  });

  it("rejects unknown tickets", async () => {
    const t = setupApp();
    await t.http.post("/api/timer/start").send({ ticketKey: "NOPE-1" }).expect(400);
    await t.http.post("/api/timer/start").send({ ticketId: 42 }).expect(404);
  });
});

describe("aggregate", () => {
  it("groups per ticket per local day with rounding up", async () => {
    const t = setupApp("2026-12-05T12:00:00Z");
    const a = await t.ticket("REQ-123", { defaultBillingType: "Development", defaultProject: "Performance" });
    const b = await t.ticket("OPS-1");
    // REQ-123 on Dec 1: 2h + 1h43m = 3h43m → 3.75
    const e1 = await t.entry(a.id, "2026-12-01T08:00:00Z", "2026-12-01T10:00:00Z", { note: "Profiled queries" });
    const e2 = await t.entry(a.id, "2026-12-01T11:00:00Z", "2026-12-01T12:43:00Z", { note: "Wrote proposal" });
    // OPS-1 on Dec 1: 10 min → 0.25
    await t.entry(b.id, "2026-12-01T13:00:00Z", "2026-12-01T13:10:00Z");

    const res = (await t.http.post("/api/aggregate").send({ from: "2026-12-01", to: "2026-12-01" }).expect(200)).body;
    expect(res.items).toHaveLength(2);
    expect(res.items[0]).toMatchObject({
      date: "2026-12-01",
      ticket: { key: "OPS-1" },
      rawMinutes: 10,
      hours: 0.25,
    });
    expect(res.items[1]).toEqual({
      date: "2026-12-01",
      ticket: {
        id: a.id,
        key: "REQ-123",
        title: "Ticket REQ-123",
        notionUrl: expect.any(String),
        notionPageId: "01234567-89ab-cdef-0123-456789abcdef",
      },
      rawMinutes: 223,
      hours: 3.75,
      billingType: "Development",
      project: "Performance",
      notes: ["Profiled queries", "Wrote proposal"],
      entryIds: [e1.id, e2.id],
    });
    expect(res.totalRawMinutes).toBe(233);
    expect(res.totalHours).toBe(4);
    expect(res.roundingMinutes).toBe(15);
  });

  it("splits entries at local midnight and clips to the range", async () => {
    const t = setupApp("2026-12-05T12:00:00Z");
    const a = await t.ticket();
    // 23:00 local Dec 1 → 01:30 local Dec 2
    const e = await t.entry(a.id, "2026-12-01T22:00:00Z", "2026-12-02T00:30:00Z");

    const both = (await t.http.post("/api/aggregate").send({ entryIds: [e.id] })).body;
    expect(both.items.map((i: { date: string; rawMinutes: number }) => [i.date, i.rawMinutes])).toEqual([
      ["2026-12-01", 60],
      ["2026-12-02", 90],
    ]);

    const clipped = (await t.http.post("/api/aggregate").send({ from: "2026-12-02", to: "2026-12-02" })).body;
    expect(clipped.items).toHaveLength(1);
    expect(clipped.items[0]).toMatchObject({ date: "2026-12-02", rawMinutes: 90, hours: 1.5 });
  });

  it("splits groups by billing type", async () => {
    const t = setupApp("2026-12-05T12:00:00Z");
    const a = await t.ticket("REQ-1", { defaultBillingType: "Development" });
    await t.entry(a.id, "2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z");
    await t.entry(a.id, "2026-12-01T09:00:00Z", "2026-12-01T09:20:00Z", { billingType: "Support" });
    await t.entry(a.id, "2026-12-01T10:00:00Z", "2026-12-01T10:20:00Z", { billingType: "Development" });

    const res = (await t.http.post("/api/aggregate").send({ from: "2026-12-01", to: "2026-12-01" })).body;
    expect(res.items.map((i: { billingType: string; rawMinutes: number; hours: number }) => [i.billingType, i.rawMinutes, i.hours])).toEqual([
      ["Development", 80, 1.5],
      ["Support", 20, 0.5],
    ]);
  });

  it("respects unpostedOnly, skips running entries and uses the rounding setting", async () => {
    const t = setupApp("2026-12-01T15:00:00Z");
    const a = await t.ticket();
    const posted = await t.entry(a.id, "2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z");
    await t.entry(a.id, "2026-12-01T10:00:00Z", "2026-12-01T10:50:00Z");
    await t.http.post("/api/entries/mark-posted").send({ entryIds: [posted.id], posted: true });
    const running = (await t.http.post("/api/timer/start").send({ ticketId: a.id })).body.entry;

    await t.http.patch("/api/settings").send({ roundingMinutes: 30 }).expect(200);

    const all = (await t.http.post("/api/aggregate").send({ from: "2026-12-01", to: "2026-12-01" })).body;
    expect(all.items[0]).toMatchObject({ rawMinutes: 110, hours: 2 });
    expect(all.skippedRunningEntryIds).toEqual([running.id]);
    expect(all.roundingMinutes).toBe(30);

    const unposted = (
      await t.http.post("/api/aggregate").send({ from: "2026-12-01", to: "2026-12-01", unpostedOnly: true })
    ).body;
    expect(unposted.items[0]).toMatchObject({ rawMinutes: 50, hours: 1 });
  });

  it("validates input", async () => {
    const t = setupApp();
    await t.http.post("/api/aggregate").send({}).expect(400);
    await t.http.post("/api/aggregate").send({ from: "2026-12-02", to: "2026-12-01" }).expect(400);
    await t.http.post("/api/aggregate").send({ entryIds: [] }).expect(400);
  });
});

describe("settings", () => {
  it("reads defaults and updates", async () => {
    const t = setupApp();
    expect((await t.http.get("/api/settings")).body).toEqual({
      roundingMinutes: 15,
      billingTypeOptions: [],
      projectOptions: [],
      postingInstructions: DEFAULT_POSTING_INSTRUCTIONS,
    });
    const res = await t.http
      .patch("/api/settings")
      .send({ billingTypeOptions: ["Development", "Support"], projectOptions: ["Performance"] })
      .expect(200);
    expect(res.body).toEqual({
      roundingMinutes: 15,
      billingTypeOptions: ["Development", "Support"],
      projectOptions: ["Performance"],
      postingInstructions: DEFAULT_POSTING_INSTRUCTIONS,
    });
    await t.http.patch("/api/settings").send({ roundingMinutes: 0 }).expect(400);
  });

  it("stores posting instructions, and an empty value restores the default", async () => {
    const t = setupApp();
    const custom = await t.http.patch("/api/settings").send({ postingInstructions: "Use the Worklogs database." });
    expect(custom.body.postingInstructions).toBe("Use the Worklogs database.");
    const reset = await t.http.patch("/api/settings").send({ postingInstructions: "" });
    expect(reset.body.postingInstructions).toBe(DEFAULT_POSTING_INSTRUCTIONS);
  });

  it("reports the display time zone", async () => {
    const t = setupApp();
    // The test script runs with TZ=Europe/Madrid.
    expect((await t.http.get("/api/config")).body).toEqual({ timeZone: "Europe/Madrid" });
  });
});

describe("errors", () => {
  it("returns 400 for malformed JSON", async () => {
    const t = setupApp();
    const res = await t.http.post("/api/tickets").set("Content-Type", "application/json").send("{bad");
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Invalid JSON body");
  });
});
