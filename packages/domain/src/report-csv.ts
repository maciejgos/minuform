import { Temporal } from "@js-temporal/polyfill";
import type { reportLedger } from "./report.ts";

type CsvEntry = { category: { taskId: string | null; description: string } };
type CsvRow = ReturnType<typeof reportLedger>[number] & { entry: CsvEntry };

const headers = "Date,Client,Project,Task,Description,Start time,End time,Decimal hours,Duration (ms),Billable,Hourly rate,Currency,Amount";

function text(value: string) {
  // CSV quoting alone does not stop spreadsheets from evaluating a cell.
  const safe = /^[\t\r\n]|^[\s\p{Cf}]*[=+\-@＝＋－＠]/u.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function money(minor: bigint | null) {
  return minor === null ? "" : `${minor / 100n}.${String(minor % 100n).padStart(2, "0")}`;
}

export function reportCsv(rows: readonly CsvRow[], names: ReadonlyMap<string, string>, timeZone: string) {
  const name = (id: string | null) => text(id === null ? "" : names.get(id) ?? "");
  const timestamp = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms)
    .toZonedDateTimeISO(timeZone).toString({ timeZoneName: "never", smallestUnit: "millisecond" });

  const lines = [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.startMs - b.startMs)
    .map(row => {
      const { description, taskId } = row.entry.category;
      const rate = row.billable ? row.entry.category.rate : null;
      return [
        row.date, name(row.clientId), name(row.projectId), name(taskId), text(description),
        timestamp(row.startMs), timestamp(row.endMs), (row.durationMs / 3_600_000).toFixed(9),
        row.durationMs, row.billable ? "Yes" : "No",
        money(rate ? BigInt(rate.hourlyMinor) : null), row.currency ?? "", money(row.amountMinor),
      ].join(",");
    });
  return [headers, ...lines, ""].join("\r\n");
}
