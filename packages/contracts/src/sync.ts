import type { TimerCommand, EntryCommand, TimerEntry, TimerResult, TimerSession } from "./timer.ts";

export interface SyncMutation {
  key: string;
  occurredAtMs: number;
  command: TimerCommand | EntryCommand;
  sessionId?: string;
  expectedRate?: TimerSession["category"]["rate"];
  entryId?: string;
}

export type SyncChange =
  | { kind: "active"; active: TimerSession | null }
  | { kind: "entry"; entry: TimerEntry };

export interface SyncSnapshot {
  cursor: string;
  active: TimerSession | null;
  entries: TimerEntry[];
}

export interface SyncPage {
  cursor: string;
  changes: SyncChange[];
  hasMore: boolean;
}

export type SyncPushResult = TimerResult;
