import assert from "node:assert/strict";
import test from "node:test";
import { reportCsv } from "../src/report-csv.ts";
import { reportLedger, summarizeReport } from "../src/report.ts";

const segment = (start: string, end: string) => ({ startMs: Date.parse(start), endMs: Date.parse(end) });
const filters = { from: "2026-03-01", through: "2026-03-31", clientId: "client", projectId: "archived" };
const category = { clientId: "client", projectId: "archived", taskId: "task", description: ' =SUM("a,b")',
  billable: true, rate: { hourlyMinor: 600, currency: "EUR" } };
const names = new Map([["client", "Łódź"], ["archived", "Archived, still visible"], ["task", "\t@task"]]);

test("monthly CSV preserves filtered report totals, snapshot rates and pauses across DST", () => {
  const dst = {
    category, segments: [segment("2026-03-29T00:30Z", "2026-03-29T01:00Z"),
      segment("2026-03-29T01:30Z", "2026-03-29T02:00Z")],
  };
  const entries = [
    dst,
    { category: { ...category, rate: { hourlyMinor: 1, currency: "PLN" } },
      segments: [segment("2026-02-28T22:30Z", "2026-02-28T23:30Z")] },
    { ...dst, category: { ...category, rate: null } },
    { ...dst, category: { ...category, billable: false } },
    { ...dst, category: { ...category, clientId: "another-client" } },
    { ...dst, category: { ...category, projectId: "another-project" } },
    { ...dst, deleted: true },
  ];
  const rows = reportLedger(entries, filters, "Europe/Warsaw");
  const totals = summarizeReport(rows);
  const [, midnight, rated, unrated, nonBillable, end] = reportCsv(rows, names, "Europe/Warsaw").split("\r\n");
  assert.equal(end, "");
  assert.equal(midnight, `2026-03-01,"Łódź","Archived, still visible","'\t@task","' =SUM(""a,b"")",2026-03-01T00:00:00.000+01:00,2026-03-01T00:30:00.000+01:00,0.500000000,1800000,Yes,0.01,PLN,0.00`);
  assert.equal(rated, `2026-03-29,"Łódź","Archived, still visible","'\t@task","' =SUM(""a,b"")",2026-03-29T01:30:00.000+01:00,2026-03-29T04:00:00.000+02:00,1.000000000,3600000,Yes,6.00,EUR,6.00`);
  assert.match(unrated, /,3600000,Yes,,,$/);
  assert.match(nonBillable, /,3600000,No,,,$/);
  const suffixes = [midnight, rated, unrated, nonBillable].map(line => line.split(",").slice(-5));
  assert.equal(suffixes.reduce((sum, [ms]) => sum + Number(ms), 0), totals.trackedMs);
  assert.equal(suffixes.reduce((sum, [ms, billable]) => sum + (billable === "Yes" ? Number(ms) : 0), 0), totals.billableMs);
  assert.deepEqual(new Map(suffixes.filter(([, , , currency]) => currency).map(([, , , currency, amount]) =>
    [currency, BigInt(amount.replace(".", ""))])), totals.amounts);
});

test("workspace time zone determines which month includes a segment, and empty CSV has headers", () => {
  const entries = [{ category, segments: [segment("2026-02-28T23:30Z", "2026-02-28T23:30:00.001Z")] }];
  const csv = reportCsv(reportLedger(entries, filters, "Asia/Kathmandu"), names, "Asia/Kathmandu");
  assert.match(csv, /2026-03-01T05:15:00\.000\+05:45,2026-03-01T05:15:00\.001\+05:45,0\.000000278,1,/);
  const empty = reportCsv(reportLedger(entries, filters, "America/New_York"), names, "America/New_York");
  assert.equal(empty, "Date,Client,Project,Task,Description,Start time,End time,Decimal hours,Duration (ms),Billable,Hourly rate,Currency,Amount\r\n");
});
