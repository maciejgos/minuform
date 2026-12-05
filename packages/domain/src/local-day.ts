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

export function entryLocalTime(ms: number, timeZone: string) {
  return zoned(ms, timeZone).toPlainDateTime().toString({ smallestUnit: "millisecond" });
}

export function entryTimeChoices(value: string, timeZone: string) {
  try {
    const local = Temporal.PlainDateTime.from(value);
    const earlier = local.toZonedDateTime(timeZone, { disambiguation: "earlier" });
    const later = local.toZonedDateTime(timeZone, { disambiguation: "later" });
    if (!earlier.toPlainDateTime().equals(local) || !later.toPlainDateTime().equals(local)) return [];
    return (earlier.epochMilliseconds === later.epochMilliseconds ? [earlier] : [earlier, later])
      .map(instant => ({ ms: instant.epochMilliseconds, offset: instant.offset }));
  } catch {
    return [];
  }
}

export function localMonthRange(month: string, timeZone: string) {
  const date = Temporal.PlainYearMonth.from(month).toPlainDate({ day: 1 });
  const start = date.toZonedDateTime(timeZone).epochMilliseconds;
  const end = date.add({ months: 1 }).toZonedDateTime(timeZone).epochMilliseconds;
  // Include all windows if a rollback crosses midnight at a month boundary.
  const day = 86_400_000;
  const windows = [...splitWorkByDate([{ startMs: start - day, endMs: end + day }], timeZone)]
    .filter(window => window.date.slice(0, 7) === month);
  return { startMs: Math.max(0, windows[0].startMs), endMs: windows.at(-1)!.endMs };
}
