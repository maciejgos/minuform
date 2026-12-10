import { Temporal } from "@js-temporal/polyfill";
import { datedLedger } from "./ledger.ts";
import type { Segment } from "./time.ts";

export type ReportPeriod = { from: string; through: string };
export type ReportFilters = ReportPeriod & { clientId: string; projectId: string };

type ReportEntry = {
  deleted?: boolean;
  segments: readonly Segment[];
  category: {
    clientId: string | null;
    projectId: string;
    billable: boolean;
    rate: { hourlyMinor: number; currency: string } | null;
  };
};

export function currentReportMonth(nowMs: number, timeZone: string): ReportPeriod {
  const today = Temporal.Instant.fromEpochMilliseconds(nowMs).toZonedDateTimeISO(timeZone).toPlainDate();
  return { from: today.with({ day: 1 }).toString(), through: today.with({ day: today.daysInMonth }).toString() };
}

export function* reportReadWindows({ from, through }: ReportPeriod) {
  const dayMs = 86_400_000;
  // Pad UTC bounds to cover all local offsets, including dates repeated at midnight.
  const utc = (date: string) => Temporal.PlainDate.from(date).toZonedDateTime("UTC").epochMilliseconds;
  const start = Math.max(0, utc(from) - dayMs);
  const end = utc(through) + 2 * dayMs;
  // Timer reads are bounded. Return whole entries so rounding can precede date filtering.
  for (let cursor = start; cursor < end; cursor += 33 * dayMs) {
    yield { startMs: cursor, endMs: Math.min(end, cursor + 33 * dayMs) };
  }
}

export function reportLedger<Entry extends ReportEntry>(entries: readonly Entry[], filters: ReportFilters, timeZone: string) {
  return entries.flatMap(entry => {
    const { clientId, projectId, billable, rate } = entry.category;
    if (entry.deleted || (filters.clientId && clientId !== filters.clientId) ||
      (filters.projectId && projectId !== filters.projectId)) return [];

    return datedLedger(entry.segments, timeZone, billable ? rate?.hourlyMinor ?? null : null)
      .filter(row => row.date >= filters.from && row.date <= filters.through)
      .map(row => ({ ...row, entry, clientId, projectId, billable, currency: billable ? rate?.currency ?? null : null }));
  });
}

export function summarizeReport(rows: ReturnType<typeof reportLedger>) {
  let trackedMs = 0;
  let billableMs = 0;
  let unratedMs = 0;
  const amounts = new Map<string, bigint>();
  const byClient = new Map<string | null, number>();
  const byProject = new Map<string, number>();
  const byDate = new Map<string, number>();
  for (const row of rows) {
    trackedMs += row.durationMs;
    byClient.set(row.clientId, (byClient.get(row.clientId) ?? 0) + row.durationMs);
    byProject.set(row.projectId, (byProject.get(row.projectId) ?? 0) + row.durationMs);
    byDate.set(row.date, (byDate.get(row.date) ?? 0) + row.durationMs);
    if (!row.billable) continue;
    billableMs += row.durationMs;
    if (row.currency && row.amountMinor !== null) {
      amounts.set(row.currency, (amounts.get(row.currency) ?? 0n) + row.amountMinor);
    } else {
      unratedMs += row.durationMs;
    }
  }
  return { trackedMs, billableMs, unratedMs, amounts, byClient, byProject, byDate };
}

export function reportTrend(period: ReportPeriod, byDate: ReadonlyMap<string, number>, weekly: boolean) {
  const through = Temporal.PlainDate.from(period.through);
  const points = new Map<string, number>();
  for (let day = Temporal.PlainDate.from(period.from); Temporal.PlainDate.compare(day, through) <= 0;
    day = day.add({ days: 1 })) {
    const date = day.toString();
    const bucket = weekly ? day.subtract({ days: day.dayOfWeek - 1 }).toString() : date;
    points.set(bucket, (points.get(bucket) ?? 0) + (byDate.get(date) ?? 0));
  }
  return [...points];
}
