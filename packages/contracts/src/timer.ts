export interface TimerJournal {
  segments: { startMs: number; endMs: number }[];
  openSinceMs: number | null;
}

export interface TimerSelection {
  projectId: string;
  taskId: string | null;
  description: string;
}

export interface TimerCategory extends TimerSelection {
  clientId: string | null;
  billable: boolean;
  rate: { hourlyMinor: number; currency: string } | null;
}

export interface TimerSession {
  id: string;
  version: number;
  category: TimerCategory;
  journal: TimerJournal;
}

export interface TimerEntry {
  id: string;
  sessionId: string;
  version: number;
  category: TimerCategory;
  segments: TimerJournal["segments"];
  durationMs: number;
  finalized?: boolean;
  deleted?: boolean;
}

type SessionVersion = { sessionId: string; expectedVersion: number };

export type TimerCommand =
  | ({ action: "start" } & TimerSelection)
  | ({ action: "pause" | "resume" } & SessionVersion)
  | ({ action: "stop"; recoveryEndMs?: number } & SessionVersion)
  | ({ action: "switch" } & SessionVersion & TimerSelection);

type EntryDetails = TimerSelection & { startMs: number; endMs: number; billable: boolean };
type EntryVersion = { entryId: string; expectedVersion: number };

export type EntryCommand =
  | ({ action: "add_entry" } & EntryDetails)
  | ({ action: "edit_entry"; reprice?: TimerCategory["rate"] } & EntryVersion & EntryDetails)
  | ({ action: "delete_entry" } & EntryVersion);

export interface TimerState {
  active: TimerSession | null;
  elapsedMs: number;
  recovery: { minimumEndMs: number } | null;
}

export interface TimerDay {
  startMs: number;
  endMs: number;
}

export type TimerDayResult = (TimerState & {
  entries: TimerEntry[];
  recentProjectIds: string[];
}) | Extract<TimerResult, { error: unknown }>;

export interface TimerTransport {
  read(day: TimerDay): Promise<TimerDayResult>;
  execute(command: TimerCommand | EntryCommand, key: string): Promise<TimerResult>;
}

export type TimerResult = (TimerState & { entry?: TimerEntry }) | {
  error: {
    code: "validation" | "unauthenticated" | "forbidden" | "not_found" |
      "stale_version" | "idempotency_conflict" | "active_timer" | "invalid_transition" |
      "clock_recovery" | "overlap" | "finalized";
    message: string;
    current?: TimerEntry;
  };
};
