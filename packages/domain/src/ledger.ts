import { splitWorkByDate } from "./local-day.ts";
import { allocateMinorUnits } from "./time.ts";
import type { Segment } from "./time.ts";

export function datedLedger(segments: readonly Segment[], timeZone: string, hourlyMinor: number | null) {
  const days = new Map<string, Segment & { durationMs: number }>();
  for (const { date, startMs, endMs } of splitWorkByDate(segments, timeZone)) {
    const day = days.get(date);
    days.set(date, {
      startMs: Math.min(startMs, day?.startMs ?? startMs),
      endMs: Math.max(endMs, day?.endMs ?? endMs),
      durationMs: (day?.durationMs ?? 0) + endMs - startMs,
    });
  }
  const dates = [...days.keys()].sort();
  const amounts = hourlyMinor === null ? null : allocateMinorUnits(dates.map(date => days.get(date)!.durationMs), hourlyMinor);
  return dates.map((date, index) => ({ date, ...days.get(date)!, amountMinor: amounts?.[index] ?? null }));
}

export function dailyLedger(segments: readonly Segment[], timeZone: string, hourlyMinor: number | null) {
  return datedLedger(segments, timeZone, hourlyMinor)
    .map(({ date, durationMs, amountMinor }) => ({ date, durationMs, amountMinor }));
}
