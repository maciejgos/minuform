import type { CatalogSnapshot, TimerCategory, TimerEntry, TimerJournal, TimerResult, TimerSession, TimerTransport } from "@minuform/contracts";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { formatMinorUnits } from "@minuform/ui/billing";
import { EntryEditor, timeField } from "@minuform/ui/entry-editor";
import { useEffect, useRef, useState } from "react";
import type { useDesktopTimer } from "./timer";
import "./sync.css";

type AuthStatus = "active" | "offline" | "expired";
type Segment = TimerJournal["segments"][number];
type Conflict = {
  id: string;
  local: { category: TimerCategory; segments: Segment[]; deleted?: boolean; version?: number };
  current: TimerEntry | null;
  entryId: string | null;
  error: { message: string };
  retryError: { message: string } | null;
  pending: boolean;
  resolvedSegments: number[];
};
type SyncStatus = { drafts: Conflict[]; pending: number; initialized: boolean; reachable?: boolean | null; active: TimerSession | null };
type Resolution = { id: string; segment?: number };

function useSyncStatus(workspaceId: string, subscribe: ReturnType<typeof useDesktopTimer>["subscribe"]) {
  const [sample, setSample] = useState<SyncStatus>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let disposed = false;
    let generation = 0;
    async function refresh() {
      const current = ++generation;
      try {
        const next = await invoke<SyncStatus>("timer_request", { workspaceId, syncStatus: true });
        if (!disposed && generation === current) {
          setSample(next);
          setFailed(false);
        }
      } catch {
        if (!disposed && generation === current) setFailed(true);
      }
    }
    const unsubscribe = subscribe(refresh, { refreshOnListen: true });
    const registration = listen<string>("timer-sync-changed", ({ payload }) => {
      if (payload === workspaceId) void refresh();
    });
    void registration.then(refresh, refresh);
    return () => {
      disposed = true;
      unsubscribe();
      void registration.then(remove => remove(), () => undefined);
    };
  }, [workspaceId, subscribe]);
  return { sample, failed };
}

function catalogName(catalog: CatalogSnapshot, id: string | null) {
  const record = catalog.records.find(record => record.id === id);
  return record && "name" in record ? record.name : undefined;
}

function Version({ label, item, catalog, openSinceMs }: {
  label: string;
  item: Conflict["local"];
  catalog: CatalogSnapshot;
  openSinceMs?: number | null;
}) {
  const { category } = item;
  const project = catalogName(catalog, category.projectId) ?? "Project unavailable";
  const task = catalogName(catalog, category.taskId);
  const format = new Intl.DateTimeFormat(undefined, {
    timeZone: catalog.timeZone ?? "UTC", dateStyle: "medium", timeStyle: "medium", hourCycle: "h23",
  });
  return <div>
    <strong>{label}{item.version !== undefined && ` · Version ${item.version}`}{item.deleted && " · Deleted"}</strong>
    <p>{project}{task && ` / ${task}`} · {category.billable ? "Billable" : "Non-billable"}</p>
    {category.billable && <p>{category.rate
      ? `${formatMinorUnits(BigInt(category.rate.hourlyMinor), category.rate.currency)}/h`
      : "Unrated"}</p>}
    {category.description && <p>{category.description}</p>}
    <ul>{item.segments.map(({ startMs, endMs }, i) => <li key={i}>
      {format.format(startMs)} – {format.format(endMs)}
    </li>)}{openSinceMs != null && <li>Running since {format.format(openSinceMs)}</li>}</ul>
  </div>;
}

function ConflictCard({ draft, catalog, workspaceId, transport, active }: {
  draft: Conflict;
  catalog: CatalogSnapshot;
  workspaceId: string;
  transport: TimerTransport;
  active: TimerSession | null;
}) {
  const [editor, setEditor] = useState<{ segment?: number; entry?: TimerEntry; trigger: HTMLButtonElement }>();
  const [confirm, setConfirm] = useState<{
    choice: "discard" | number | { entry: TimerEntry };
  }>();
  const [working, setWorking] = useState(false);
  const [feedback, setFeedback] = useState("");
  const summary = useRef<HTMLElement>(null);
  const current = draft.current && !draft.current.deleted && !draft.current.finalized ? draft.current : undefined;
  const remaining = draft.local.segments.map((range, segment) => ({ range, segment }))
    .filter(({ segment }) => !draft.resolvedSegments.includes(segment));
  const resolve = (segment?: number): Resolution => ({ id: draft.id, segment });

  function cancelConfirmation() {
    summary.current?.focus();
    setConfirm(undefined);
  }
  async function act() {
    if (working || !confirm) return;
    const { choice } = confirm;
    setWorking(true);
    setFeedback("");
    try {
      const result = await invoke<{ error?: { message: string } }>("timer_request", {
        workspaceId,
        resolution: resolve(typeof choice === "number" ? choice : undefined),
        mutation: typeof choice === "object" ? {
          key: crypto.randomUUID(),
          command: { action: "delete_entry", entryId: choice.entry.id, expectedVersion: choice.entry.version },
        } : undefined,
      });
      if (result.error) {
        setFeedback(result.error.message);
      } else {
        cancelConfirmation();
      }
    } catch {
      setFeedback("Couldn’t confirm the change. Review the draft before trying again.");
    } finally {
      setWorking(false);
    }
  }

  const selected = editor && (editor.segment === undefined
    ? { startMs: draft.local.segments[0]?.startMs, endMs: draft.local.segments.at(-1)?.endMs }
    : draft.local.segments[editor.segment]);
  const { category } = draft.local;
  const zone = catalog.timeZone ?? "UTC";
  function closeEditor() {
    editor?.trigger.focus();
    setEditor(undefined);
  }
  return <details className="sync-conflict">
    <summary ref={summary}>{catalogName(catalog, category.projectId) ?? "Time entry"} · {
      draft.pending ? "Recovery pending sync" : draft.local.deleted ? "Review deletion" : "Review time draft"
    }</summary>
    <p>{draft.retryError?.message ?? draft.error.message}</p>
    <div className="sync-versions">
      <Version label="Local version" item={draft.local} catalog={catalog} />
      {draft.current ? <Version label="Server version" item={draft.current} catalog={catalog} />
        : draft.entryId ? <p>The server has no live version of this entry.</p>
        : active && <Version label="Current timer" item={{
          category: active.category, segments: active.journal.segments, version: active.version,
        }} catalog={catalog} openSinceMs={active.journal.openSinceMs} />}
    </div>
    {!draft.pending && confirm === undefined && <div className="today-actions sync-actions">
      {current && (draft.local.deleted ?
        <button type="button" onClick={() => setConfirm({ choice: { entry: current } })}>Review deletion of saved version</button>
        : <button type="button" onClick={event => setEditor({ entry: current, trigger: event.currentTarget })}>Review and apply my edit</button>)}
      <button type="button" onClick={() => setConfirm({ choice: "discard" })}>{draft.current ? "Keep server version" : "Discard draft"}</button>
    </div>}
    {!draft.pending && confirm === undefined && !draft.local.deleted && remaining.length > 0 &&
      <ol className="sync-segments">{remaining.map(({ range, segment }) => <li key={segment}>
        <div className="today-actions sync-actions">
          <button type="button" disabled={range.startMs >= range.endMs}
            onClick={event => setEditor({ segment, trigger: event.currentTarget })}>Review segment {segment + 1}</button>
          <button type="button" onClick={() => setConfirm({ choice: segment })}>Discard segment {segment + 1}</button>
        </div>
      </li>)}</ol>}
    {confirm !== undefined && <div className="entry-confirm">
      <p>{typeof confirm.choice === "object" ? `Delete saved version ${confirm.choice.entry.version}?`
        : confirm.choice === "discard" ? "Discard this local change?" : `Discard segment ${confirm.choice + 1}?`}</p>
      <div className="today-actions sync-actions">
        <button type="button" autoFocus disabled={working} onClick={cancelConfirmation}>Cancel</button>
        <button type="button" disabled={working || (typeof confirm.choice === "object" && !current)}
          onClick={() => void act()}>{typeof confirm.choice === "object" ? "Confirm deletion" : "Confirm discard"}</button>
      </div>
    </div>}
    {feedback && <p className="entry-error" role="alert">{feedback}</p>}
    {editor && selected?.startMs !== undefined && selected.endMs !== undefined &&
      <EntryEditor recovering catalog={catalog} timeZone={zone} available onRecovery={() => true}
        selection={{ trigger: editor.trigger, recovery: { timeZone: zone, draft: {
          entry: editor.entry,
          start: timeField(selected.startMs, zone), end: timeField(selected.endMs, zone),
          projectId: category.projectId, taskId: category.taskId ?? "",
          description: category.description, billable: category.billable,
        } } }} transport={{ read: transport.read, execute: (command, key) =>
          invoke<TimerResult>("timer_request", { workspaceId, mutation: { command, key }, resolution: resolve(editor.segment) }) }}
        onClose={closeEditor} onSaved={closeEditor} />}
  </details>;
}

export function DesktopSync({ workspaceId, catalog, timer, authStatus, openMain }: {
  workspaceId: string;
  catalog: CatalogSnapshot;
  timer: ReturnType<typeof useDesktopTimer>;
  authStatus: AuthStatus;
  openMain?: (review: boolean) => void;
}) {
  const { sample, failed } = useSyncStatus(workspaceId, timer.subscribe);
  const drafts = sample?.drafts ?? [];
  const status = authStatus === "expired" ? "Sign in to sync"
    : authStatus === "offline" ? "Offline · Work stays on this Mac"
    : failed ? "Sync status unavailable"
    : sample?.reachable === false ? "Sync unavailable · Work stays on this Mac"
    : sample?.pending ? "Saved on this Mac · Pending sync"
    : sample?.initialized ? drafts.length ? "Other work synced" : "Synced"
    : "Checking sync…";
  return <section className="desktop-sync" aria-label="Sync">
    <p role="status">{status}{drafts.length > 0 && ` · ${drafts.length} to review`}</p>
    {openMain ? <div className="today-compact-rows"><button type="button" onClick={() => openMain(drafts.length > 0)}>
      <span className="today-row-symbol" aria-hidden="true">↗</span>
      {authStatus === "expired" ? "Open Minuform to sign in" : drafts.length ? "Open Minuform to review" : "Open Minuform"}
    </button></div>
      : drafts.map(draft => <ConflictCard key={draft.id} draft={draft} catalog={catalog} active={sample?.active ?? null}
        workspaceId={workspaceId} transport={timer.transport} />)}
  </section>;
}
