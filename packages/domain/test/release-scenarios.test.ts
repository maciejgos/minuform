import assert from "node:assert/strict";
import test from "node:test";
import { dailyLedger } from "../src/ledger.ts";
import { elapsedMs } from "../src/time.ts";

const minute = 60_000;

test("restart restores running time through sleep and excludes paused time", () => {
  const journal = { segments: [{ startMs: 0, endMs: 5 * minute }], openSinceMs: 10 * minute };
  const restored = JSON.parse(JSON.stringify(journal));
  assert.equal(elapsedMs(restored, 55 * minute), 50 * minute);
  assert.equal(elapsedMs({ ...restored, openSinceMs: null }, 55 * minute), 5 * minute);
  assert.throws(() => elapsedMs(restored, 9 * minute), RangeError);
});

test("seven minutes are billed as seven minutes", () => {
  const startMs = Date.parse("2026-11-01T12:00:00Z");
  assert.deepEqual(dailyLedger([{ startMs, endMs: startMs + 7 * minute }], "Europe/Warsaw", 18_000), [
    { date: "2026-11-01", durationMs: 7 * minute, amountMinor: 2_100n },
  ]);
});

test("month close uses local midnight and preserves the rounded entry amount", () => {
  const slices = dailyLedger([{
    startMs: Date.parse("2026-11-30T22:50:00Z"),
    endMs: Date.parse("2026-11-30T23:20:00Z"),
  }], "Europe/Warsaw", 101);
  assert.deepEqual(slices, [
    { date: "2026-11-30", durationMs: 10 * minute, amountMinor: 17n },
    { date: "2026-12-01", durationMs: 20 * minute, amountMinor: 34n },
  ]);
});

test("the shorter spring clock-change day retains actual elapsed time", () => {
  const slices = dailyLedger([{
    startMs: Date.parse("2026-03-28T23:00:00Z"),
    endMs: Date.parse("2026-03-29T22:01:00Z"),
  }], "Europe/Warsaw", null);
  assert.deepEqual(slices, [
    { date: "2026-03-29", durationMs: 23 * 60 * minute, amountMinor: null },
    { date: "2026-03-30", durationMs: minute, amountMinor: null },
  ]);
});

test("a rollback across midnight assigns both occurrences to the correct month", () => {
  const slices = dailyLedger([{
    startMs: Date.parse("2009-11-01T02:29:00Z"),
    endMs: Date.parse("2009-11-01T03:31:00Z"),
  }], "America/St_Johns", 6_000);
  assert.deepEqual(slices, [
    { date: "2009-10-31", durationMs: 60 * minute, amountMinor: 6_000n },
    { date: "2009-11-01", durationMs: 2 * minute, amountMinor: 200n },
  ]);
});
