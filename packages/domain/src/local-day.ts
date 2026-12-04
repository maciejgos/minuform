import { Temporal } from "@js-temporal/polyfill";
import type { Segment } from "./time.ts";

function zoned(ms: number, timeZone: string) {
  return Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(timeZone);
}

export function* splitWorkByDate(segments: readonly Segment[], timeZone: string) {
  for (const { startMs, endMs } of segments) {
    if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || endMs < startMs) {
      throw new RangeError("Invalid work segment");
    }
    let start = startMs;
    while (start < endMs) {
      const local = zoned(start, timeZone);
      const date = local.toPlainDate();
      const nextMidnight = date.add({ days: 1 }).toPlainDateTime();
      // The next wall-clock midnight is valid only until the offset changes.
      const untilMidnight = local.toPlainDateTime().until(nextMidnight).total("milliseconds");
      const transition = local.getTimeZoneTransition("next");
      const end = Math.min(endMs, start + untilMidnight, transition?.epochMilliseconds ?? Infinity);
      yield { date: date.toString(), startMs: start, endMs: end };
      start = end;
    }
  }
}

export function localDay(nowMs: number, timeZone: string) {
  const local = zoned(nowMs, timeZone);
  const date = local.toPlainDate().toString();
  const nominalStart = local.startOfDay().epochMilliseconds;
  const nominalEnd = local.add({ days: 1 }).startOfDay().epochMilliseconds;
  // A rollback across midnight can bring the date back after its first nominal end.
  const day = 86_400_000;
  const windows = [...splitWorkByDate(
    [{ startMs: nominalStart - day, endMs: nominalEnd + day }], timeZone,
  )].filter(window => window.date === date);
  return {
    date,
    windows,
    startMs: windows[0].startMs,
    endMs: windows[windows.length - 1].endMs,
    refreshAtMs: windows.find(window => window.endMs > nowMs)!.endMs,
  };
}

export function workForDay(segments: readonly Segment[], day: ReturnType<typeof localDay>) {
  const slices = segments.flatMap(segment => day.windows.flatMap(window => {
    const startMs = Math.max(window.startMs, segment.startMs);
    const endMs = Math.min(window.endMs, segment.endMs);
    return endMs > startMs ? [{ startMs, endMs }] : [];
  }));
  if (slices.length) return slices;
  const first = segments[0];
  return first && segments.every(segment => segment.startMs === segment.endMs) &&
    day.windows.some(window => first.startMs >= window.startMs && first.startMs < window.endMs)
    ? [first] : [];
}
