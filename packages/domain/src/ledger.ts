import { Temporal } from "@js-temporal/polyfill";
import { allocateMinorUnits } from "./time.ts";
import type { Segment } from "./time.ts";

export function dailyLedger(segments: readonly Segment[], timeZone: string, hourlyMinor: number | null) {
  const durations = new Map<string, number>();
  for (const { startMs, endMs } of segments) {
    if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || endMs < startMs) {
      throw new RangeError("Invalid work segment");
    }
    let start = startMs;
    while (start < endMs) {
      const local = Temporal.Instant.fromEpochMilliseconds(start).toZonedDateTimeISO(timeZone);
      const date = local.toPlainDate();
      const nextMidnight = date.add({ days: 1 }).toPlainDateTime();
      // This midnight calculation holds only while the UTC offset stays constant.
      const untilMidnight = local.toPlainDateTime().until(nextMidnight).total("milliseconds");
      const transition = local.getTimeZoneTransition("next");
      const end = Math.min(endMs, start + untilMidnight, transition?.epochMilliseconds ?? Infinity);
      const key = date.toString();
      durations.set(key, (durations.get(key) ?? 0) + end - start);
      start = end;
    }
  }
  const dates = [...durations.keys()].sort();
  const milliseconds = dates.map(date => durations.get(date)!);
  const amounts = hourlyMinor === null ? null : allocateMinorUnits(milliseconds, hourlyMinor);
  return dates.map((date, index) => ({
    date, durationMs: milliseconds[index], amountMinor: amounts?.[index] ?? null,
  }));
}
