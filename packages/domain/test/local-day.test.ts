import assert from "node:assert/strict";
import test from "node:test";
import { localDay, localMonthRange, workForDay } from "../src/local-day.ts";
import { dailyLedger } from "../src/ledger.ts";

const ms = Date.parse;

test("Today clips work to the workspace day on a DST change and excludes a pause", () => {
  const day = localDay(ms("2026-03-29T12:00:00Z"), "Europe/Warsaw");
  assert.equal(day.startMs, ms("2026-03-28T23:00:00Z"));
  assert.equal(day.endMs, ms("2026-03-29T22:00:00Z"));
  assert.deepEqual(workForDay([
    { startMs: day.startMs - 3000, endMs: day.startMs + 1000 },
    { startMs: day.startMs + 2000, endMs: day.endMs + 1000 },
    { startMs: day.endMs, endMs: day.endMs + 3000 },
  ], day).reduce((total, segment) => total + segment.endMs - segment.startMs, 0), day.endMs - day.startMs - 1000);
});

test("Today agrees with the ledger when dates alternate during a midnight rollback", () => {
  const segments = [{ startMs: ms("2009-11-01T02:29:00Z"), endMs: ms("2009-11-01T03:31:00Z") }];
  const timeZone = "America/St_Johns";
  const expected = dailyLedger(segments, timeZone, null);
  const results = ["2009-10-31T12:00:00Z", "2009-11-01T12:00:00Z"].map(sample => {
    const day = localDay(ms(sample), timeZone);
    const durationMs = workForDay(segments, day).reduce((total, segment) => total + segment.endMs - segment.startMs, 0);
    return { date: day.date, durationMs, amountMinor: null };
  });
  assert.deepEqual(results, expected);
  const firstNovember = localDay(ms("2009-11-01T02:30:30Z"), timeZone);
  assert.equal(firstNovember.refreshAtMs, ms("2009-11-01T02:31:00Z"));
});

test("Today carries a saved zero-duration entry on its start date only", () => {
  const instant = ms("2026-12-04T00:00:00Z");
  const segments = [{ startMs: instant, endMs: instant }];
  assert.deepEqual(workForDay(segments, localDay(instant, "UTC")), segments);
  assert.deepEqual(workForDay(segments, localDay(instant - 1, "UTC")), []);
});

test("History reads both sides of a month boundary during a midnight rollback", () => {
  const zone = "America/St_Johns";
  assert.equal(localMonthRange("2009-10", zone).endMs, ms("2009-11-01T03:30:00Z"));
  assert.equal(localMonthRange("2009-11", zone).startMs, ms("2009-11-01T02:30:00Z"));
});
