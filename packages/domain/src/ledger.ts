import { splitWorkByDate } from "./local-day.ts";
import { allocateMinorUnits } from "./time.ts";
import type { Segment } from "./time.ts";

export function dailyLedger(segments: readonly Segment[], timeZone: string, hourlyMinor: number | null) {
  const durations = new Map<string, number>();
  for (const { date, startMs, endMs } of splitWorkByDate(segments, timeZone)) {
    durations.set(date, (durations.get(date) ?? 0) + endMs - startMs);
  }
  const dates = [...durations.keys()].sort();
  const milliseconds = dates.map(date => durations.get(date)!);
  const amounts = hourlyMinor === null ? null : allocateMinorUnits(milliseconds, hourlyMinor);
  return dates.map((date, index) => ({
    date, durationMs: milliseconds[index], amountMinor: amounts?.[index] ?? null,
  }));
}
