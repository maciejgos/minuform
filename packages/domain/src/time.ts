export interface Segment {
  startMs: number;
  endMs: number;
}

export interface TimerJournal {
  segments: Segment[];
  openSinceMs: number | null;
}

export function elapsedMs(journal: TimerJournal, nowMs: number): number {
  const { openSinceMs, segments } = journal;
  if (openSinceMs !== null && nowMs < openSinceMs) {
    throw new RangeError("Clock is behind the open segment");
  }
  return segments.reduce((total, segment) => total + segment.endMs - segment.startMs,
    openSinceMs === null ? 0 : nowMs - openSinceMs);
}

export function allocateMinorUnits(durationsMs: readonly number[], hourlyMinor: number): bigint[] {
  const denominator = 3_600_000n;
  const numerators = durationsMs.map(duration => BigInt(duration) * BigInt(hourlyMinor));
  const amounts = numerators.map(value => value / denominator);
  const total = (numerators.reduce((sum, value) => sum + value, 0n) + denominator / 2n) / denominator;
  const remainder = total - amounts.reduce((sum, amount) => sum + amount, 0n);
  // Input is in date order. Equal remainders are allocated to the earlier date.
  const ranked = numerators.map((value, index) => ({ index, remainder: value % denominator }));
  ranked.sort((a, b) => Number(b.remainder - a.remainder) || a.index - b.index);
  for (const { index } of ranked.slice(0, Number(remainder))) amounts[index] += 1n;
  return amounts;
}

export function timerBoundary(journal: TimerJournal): number {
  return journal.openSinceMs ?? journal.segments.at(-1)?.endMs ?? 0;
}

export function transitionTimer(
  journal: TimerJournal,
  action: "pause" | "resume" | "stop",
  nowMs: number,
): TimerJournal | "invalid_transition" | "clock_recovery" {
  const running = journal.openSinceMs !== null;
  if ((action === "pause" && !running) || (action === "resume" && running)) return "invalid_transition";
  if ((running || action === "resume") && nowMs < timerBoundary(journal)) return "clock_recovery";
  if (action === "resume") return { ...journal, openSinceMs: nowMs };
  const open = journal.openSinceMs;
  return {
    openSinceMs: null,
    segments: open === null ? journal.segments : [...journal.segments, { startMs: open, endMs: nowMs }],
  };
}
