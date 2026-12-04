import type { Segment } from "./time.ts";

export function entrySegments(prior: readonly Segment[] | undefined, startMs: number, endMs: number): Segment[] | undefined {
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) ||
    startMs < 0 || endMs > 8_640_000_000_000_000 || endMs < startMs) return;

  if (prior && startMs === prior[0]?.startMs && endMs === prior.at(-1)?.endMs) return [...prior];
  if (endMs === startMs) return;

  const segments = prior?.map(segment => ({ ...segment })) ?? [{ startMs, endMs }];
  const first = segments[0];
  const last = segments.at(-1);
  if (!first || !last) return;
  first.startMs = startMs;
  last.endMs = endMs;
  if ((startMs !== prior?.[0]?.startMs && first.endMs <= startMs) ||
    (endMs !== prior?.at(-1)?.endMs && endMs <= last.startMs)) return;
  return segments;
}

export function workOverlaps(proposed: readonly Segment[], existing: readonly Segment[], openSinceMs: number | null = null) {
  return proposed.some(({ startMs, endMs }) => endMs > startMs && (
    (openSinceMs !== null && endMs > openSinceMs) ||
    existing.some(prior => Math.max(startMs, prior.startMs) < Math.min(endMs, prior.endMs))
  ));
}
