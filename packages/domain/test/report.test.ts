import assert from "node:assert/strict";
import test from "node:test";
import { currentReportMonth, reportLedger, reportReadWindows, reportTrend, summarizeReport } from "../src/report.ts";

const segment = (start: string, end: string) => ({ startMs: Date.parse(start), endMs: Date.parse(end) });
const client = "client";
const project = "project";
const timeZone = "Europe/Warsaw";

test("monthly client report preserves full-entry rounding, currencies and paused time", () => {
  const category = { clientId: client, projectId: project, billable: true, rate: { hourlyMinor: 1, currency: "PLN" } };
  const entry = {
    category, segments: [segment("2026-02-28T22:30Z", "2026-02-28T23:30Z")],
  };
  const later = {
    category: { ...category, rate: { hourlyMinor: 600, currency: "EUR" } },
    segments: [segment("2026-03-29T00:30Z", "2026-03-29T01:00Z"),
      segment("2026-03-29T01:30Z", "2026-03-29T02:00Z")],
  };
  const entries = [
    entry, later,
    { ...later, category: { ...category, rate: null } },
    { ...later, category: { ...category, billable: false } },
    { ...later, category: { ...category, clientId: null } },
    { ...later, category: { ...category, projectId: "other-project" } },
    { ...later, deleted: true },
  ];
  const period = { from: "2026-03-01", through: "2026-03-31" };
  const result = summarizeReport(reportLedger(entries, { ...period, clientId: client, projectId: project }, timeZone));

  assert.equal(result.trackedMs, 12_600_000);
  assert.equal(result.billableMs, 9_000_000);
  assert.equal(result.unratedMs, 3_600_000);
  assert.deepEqual(result.amounts, new Map([["PLN", 0n], ["EUR", 600n]]));
  assert.deepEqual(result.byClient, new Map([[client, 12_600_000]]));
  assert.deepEqual(result.byProject, new Map([[project, 12_600_000]]));
  assert.deepEqual(result.byDate, new Map([["2026-03-01", 1_800_000], ["2026-03-29", 10_800_000]]));
  assert.deepEqual(reportTrend(period, result.byDate, true).filter(([, ms]) => ms > 0),
    [["2026-02-23", 1_800_000], ["2026-03-23", 10_800_000]]);
  assert.equal(reportTrend(period, result.byDate, false).length, 31);
});

test("period reads cover local boundaries and honor the timer transport's range limit", () => {
  assert.deepEqual(currentReportMonth(Date.parse("2026-02-28T23:30Z"), timeZone), {
    from: "2026-03-01", through: "2026-03-31",
  });
  const ranges = [...reportReadWindows({ from: "2026-02-01", through: "2026-03-31" })];
  assert.equal(ranges[0].startMs, Date.parse("2026-01-31T00:00Z"));
  assert.equal(ranges[0].endMs, ranges[1].startMs);
  assert.equal(ranges[1].endMs, Date.parse("2026-04-02T00:00Z"));
  assert.ok(ranges.every(range => range.endMs - range.startMs <= 33 * 86_400_000));
});
