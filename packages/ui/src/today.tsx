"use client";

import { Select } from "./select";

import type {
  CatalogRecord, CatalogSnapshot, TimerCommand, TimerDayResult, TimerEntry,
  TimerSelection, TimerTransport,
} from "@minuform/contracts";
import { EntryEditor, useTodayEntryControls, useEntryRecovery } from "./entry-editor";
import { useOnline } from "./connection";
import { dailyLedger } from "@minuform/domain/ledger";
import { formatMinorUnits } from "./billing";
import { localDay, workForDay } from "@minuform/domain/local-day";
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type Ref,
} from "react";

type Project = Extract<CatalogRecord, { kind: "project" }>;
type DayData = Exclude<TimerDayResult, { error: unknown }>;
type Attempt = { command: TimerCommand; key: string };
type Editor = { mode: "start" | "switch"; sessionId?: string; draft: TimerSelection };
type Interaction = { editor?: Editor; attempt?: Attempt };

function useInteraction(workspaceId: string, desktopDraftScope?: string) {
  const key = desktopDraftScope ? `minuform.timer-draft.v1.${desktopDraftScope}` : `minuform.today.v1.${workspaceId}`;
  const [storageError, setStorageError] = useState(false);
  const current = useRef<Interaction>({});
  const [interaction, setInteraction] = useState<Interaction>();
  useEffect(() => {
    try {
      const storage = desktopDraftScope ? localStorage : sessionStorage;
      const stored = storage.getItem(key);
      const restored = stored ? JSON.parse(stored) as Interaction | null : null;
      current.current = restored && typeof restored === "object" ? restored : {};
    } catch {
      current.current = {};
    }
    setInteraction(current.current);
  }, [desktopDraftScope, key]);

  function update(patch: Partial<Interaction>, submitting = false) {
    const next = { ...current.current, ...patch };
    try {
      const storage = desktopDraftScope ? localStorage : sessionStorage;
      if (next.editor || next.attempt) storage.setItem(key, JSON.stringify(next));
      else storage.removeItem(key);
      setStorageError(false);
    } catch {
      if (desktopDraftScope) {
        setStorageError(true);
        if (submitting) return false;
      }
    }
    current.current = next;
    setInteraction(next);
    return true;
  }

  return { interaction, update, storageError };
}

type Subscribe = (refresh: () => void) => () => void;

function useTodayDate(timeZone: string) {
  const [now, setNow] = useState<number>();
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;
    function schedule() {
      clearTimeout(timeout);
      const current = Date.now();
      setNow(current);
      timeout = setTimeout(schedule, localDay(current, timeZone).refreshAtMs - current);
    }
    schedule();
    window.addEventListener("focus", schedule);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("focus", schedule);
    };
  }, [timeZone]);
  return useMemo(() => now === undefined ? undefined : localDay(now, timeZone), [now, timeZone]);
}

function formatTime(ms: number, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(ms);
}

function duration(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  if (!minutes && ms > 0) return "<1m";
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

export function useElapsedTime(elapsedMs: number, sampledAt: number, running: boolean) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const interval = setInterval(() => setTick(performance.now()), 250);
    return () => clearInterval(interval);
  }, [running]);
  const total = Math.floor((elapsedMs + (running ? Math.max(0, tick - sampledAt) : 0)) / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = total % 60;
  const display = [hours, minutes, seconds].map(value => String(value).padStart(2, "0")).join(":");
  return { total, hours, minutes, seconds, display };
}

function Elapsed({ elapsedMs, sampledAt, running }: {
  elapsedMs: number;
  sampledAt: number;
  running: boolean;
}) {
  const { total, hours, minutes, seconds, display } = useElapsedTime(elapsedMs, sampledAt, running);
  return <time className="today-elapsed" dateTime={`PT${total}S`}
    aria-label={`${hours} hours, ${minutes} minutes, ${seconds} seconds`}>
    {display}
  </time>;
}

function entryRows(entries: TimerEntry[], day: ReturnType<typeof localDay>) {
  return entries.flatMap(entry => {
    if (entry.deleted) return [];
    const segments = workForDay(entry.segments, day);
    if (!segments.length) return [];
    return [{ entry, start: segments[0].startMs,
      elapsed: segments.reduce((total, segment) => total + segment.endMs - segment.startMs, 0) }];
  }).sort((a, b) => a.start - b.start || a.entry.id.localeCompare(b.entry.id));
}

function useTimer(transport: TimerTransport, startMs: number | undefined, endMs: number | undefined,
  connected: boolean, subscribe?: Subscribe) {
  const [data, setData] = useState<DayData>();
  const [sampledAt, setSampledAt] = useState(0);
  const [message, setMessage] = useState("");
  const [readError, setReadError] = useState("");
  const [pending, setPending] = useState(false);
  const [loadedDay, setLoadedDay] = useState<number>();
  const generation = useRef(0);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current || !connected || startMs === undefined || endMs === undefined) return;
    const request = ++generation.current;
    try {
      const result = await transport.read({ startMs, endMs });
      if (request !== generation.current) return;
      if ("error" in result) {
        setReadError(result.error.message);
      } else {
        setData(result);
        setSampledAt(performance.now());
        setLoadedDay(startMs);
        setReadError("");
      }
    } catch {
      if (request === generation.current) setReadError("Couldn’t load the timer. Try again.");
    }
  }, [transport, startMs, endMs, connected]);

  useEffect(() => {
    if (!pending) void refresh();
    const update = () => void refresh();
    window.addEventListener("focus", update);
    const unsubscribe = subscribe?.(update);
    return () => {
      generation.current++;
      window.removeEventListener("focus", update);
      unsubscribe?.();
    };
  }, [pending, refresh, subscribe]);

  async function execute(attempt: Attempt) {
    if (busy.current || !connected) return "uncertain";
    busy.current = true;
    generation.current++;
    setPending(true);
    setMessage("");
    try {
      const result = await transport.execute(attempt.command, attempt.key);
      if ("error" in result) {
        setMessage(result.error.message);
        return "rejected";
      }
      const entry = result.entry;
      setData(current => ({
        ...result,
        entries: entry ? [...(current?.entries ?? []).filter(row => row.id !== entry.id), entry]
          : current?.entries ?? [],
        recentProjectIds: entry
          ? [entry.category.projectId, ...(current?.recentProjectIds ?? []).filter(id => id !== entry.category.projectId)]
          : current?.recentProjectIds ?? [],
      }));
      setSampledAt(performance.now());
      return "saved";
    } catch {
      setMessage("Couldn’t confirm the timer action. Retry to check its result.");
      return "uncertain";
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function acceptEntry(entry: TimerEntry) {
    generation.current++;
    setData(current => current && ({
      ...current, entries: [...current.entries.filter(row => row.id !== entry.id), ...(entry.deleted ? [] : [entry])],
    }));
    void refresh();
  }

  return { data, sampledAt, message, readError, pending, execute, refresh, loadedDay, acceptEntry };
}

export function Today({ workspaceId, catalog, transport, offline = false, local = false, subscribe, compact, desktopDraftScope }: {
  workspaceId: string;
  catalog: CatalogSnapshot;
  transport: TimerTransport;
  offline?: boolean;
  local?: boolean;
  desktopDraftScope?: string;
  subscribe?: Subscribe;
  compact?: boolean;
}) {
  // Existing workspaces default to UTC. The Mac refreshes its cached zone with the catalog.
  const timeZone = catalog.timeZone ?? "UTC";
  const day = useTodayDate(timeZone);
  const online = useOnline();
  const disconnected = offline || !online || !!catalog.offline;
  const canWriteEntries = local || !disconnected;
  const timer = useTimer(transport, day?.startMs, day?.endMs, local || online, subscribe);
  const { data, pending } = timer;
  const entryControls = useTodayEntryControls();
  const disableEntryAction = entryControls?.setDisabled;
  const { entryRecovery, updateEntryRecovery } = useEntryRecovery(workspaceId, desktopDraftScope);
  useEffect(() => {
    disableEntryAction?.(!data || !canWriteEntries || entryRecovery !== null);
  }, [data, canWriteEntries, disableEntryAction, entryRecovery]);

  const [entryFeedback, setEntryFeedback] = useState("");
  const { interaction, update, storageError } = useInteraction(workspaceId, desktopDraftScope);
  const retry = interaction?.attempt;
  const editor = interaction?.editor;
  const mode = editor?.mode;
  const draft = editor?.draft;
  const mounted = useRef(false);
  const sending = useRef(false);
  const reviewSwitch = useRef<HTMLButtonElement>(null);
  const retryControl = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const primary = useRef<HTMLButtonElement>(null);
  const projectControl = useRef<HTMLButtonElement>(null);
  const focusAfterAction = useRef<HTMLButtonElement | "primary" | undefined>(undefined);
  const selectionTrigger = useRef<HTMLButtonElement | null>(null);

  const records = useMemo(() => new Map(catalog.records.filter(record => record.kind !== "workspace_rate").map(record => [record.id, record])), [catalog.records]);
  const projects = useMemo(() => catalog.records
    .filter((record): record is Project => record.kind === "project" && !record.archived
      && (record.clientId === null || records.get(record.clientId)?.archived === false))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), [catalog.records, records]);

  const defaultProject = data?.recentProjectIds.map(id => projects.find(project => project.id === id)).find(Boolean)
    ?? projects.find(project => project.id === catalog.firstProjectId)
    ?? (projects.length === 1 ? projects[0] : undefined);
  const active = data?.active;
  const paused = !!active && active.journal.openSinceMs === null;
  const running = !!active && !paused && !data?.recovery;
  const available = !!interaction && !!data && (local || online) && !pending && !retry;
  const sessionChanged = !!editor && !!data &&
    (editor.mode === "switch" ? active?.id !== editor.sessionId : !!active);
  const choices = mode === "switch" ? projects.filter(project => project.id !== active?.category.projectId) : projects;
  const recentRank = new Map((compact ? data?.recentProjectIds ?? [] : []).map((id, rank) => [id, rank]));
  const sortedChoices = compact ? [...choices].sort((a, b) =>
    (recentRank.get(a.id) ?? Infinity) - (recentRank.get(b.id) ?? Infinity)) : choices;
  const selectedProject = choices.find(project => project.id === draft?.projectId);
  const tasks = catalog.records.filter((record): record is Extract<CatalogRecord, { kind: "task" }> => record.kind === "task" && !record.archived
    && record.projectId === selectedProject?.id);
  const rows = useMemo(() => day && data ? entryRows(data.entries, day) : [], [day, data]);
  const tracked = rows.reduce((total, row) => total + row.elapsed, 0);
  const billable = rows.reduce((total, row) => total + (row.entry.category.billable ? row.elapsed : 0), 0);
  const { values, unratedMs } = useMemo(() => {
    const values = new Map<string, bigint>();
    let unratedMs = 0;
    for (const { entry, elapsed } of rows) {
      if (!entry.category.billable) continue;
      const rate = entry.category.rate;
      if (!rate) {
        unratedMs += elapsed;
        continue;
      }
      const amount = dailyLedger(entry.segments, timeZone, rate.hourlyMinor)
        .find(slice => slice.date === day?.date)?.amountMinor ?? 0n;
      values.set(rate.currency, (values.get(rate.currency) ?? 0n) + amount);
    }
    return { values: [...values].sort(([left], [right]) => left.localeCompare(right)), unratedMs };
  }, [rows, day, timeZone]);
  const hasDay = day !== undefined && day.startMs === timer.loadedDay;

  useEffect(() => {
    if (pending) return;
    if (retry) retryControl.current?.focus();
    else if (sessionChanged) reviewSwitch.current?.focus();
    else if (mode) projectControl.current?.focus();
    else if (focusAfterAction.current) {
      const target = focusAfterAction.current;
      focusAfterAction.current = undefined;
      (target === "primary" || !target.isConnected ? primary.current : target)?.focus();
    }
  }, [mode, pending, retry, sessionChanged, available]);

  function context(projectId: string, clientId: string | null, taskId: string | null) {
    return [clientId && records.get(clientId)?.name, records.get(projectId)?.name ?? "Project",
      taskId && records.get(taskId)?.name].filter(Boolean).join(" / ");
  }

  function openSelection(next: "start" | "switch", trigger: HTMLButtonElement | null) {
    selectionTrigger.current = trigger;
    update({ editor: {
      mode: next, sessionId: active?.id,
      draft: { projectId: next === "start" ? defaultProject?.id ?? "" : "", taskId: null, description: "" },
    } });
  }

  function updateDraft(patch: Partial<TimerSelection>) {
    if (editor) update({ editor: { ...editor, draft: { ...editor.draft, ...patch } } });
  }

  function closeSelection() {
    focusAfterAction.current = selectionTrigger.current ?? "primary";
    update({ editor: undefined });
  }

  async function send(command: TimerCommand, attempt: Attempt = { command, key: crypto.randomUUID() }) {
    if (sending.current || !update({ attempt }, true)) return;
    sending.current = true;
    try {
      const outcome = await timer.execute(attempt);
      // Leave the receipt key in storage if this view closed while delivery was in flight.
      if (!mounted.current || outcome === "uncertain") return;
      if (outcome === "saved" && (command.action === "start" || command.action === "switch")) {
        focusAfterAction.current = "primary";
        update({ attempt: undefined, editor: undefined });
      } else {
        if (outcome === "saved") focusAfterAction.current = "primary";
        update({ attempt: undefined });
      }
    } finally {
      sending.current = false;
    }
  }

  function start() {
    if (defaultProject) void send({ action: "start", projectId: defaultProject.id, taskId: null, description: "" });
    else openSelection("start", primary.current);
  }

  function submitSelection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !selectedProject || !available || sessionChanged) return;
    const selection = { ...draft, taskId: tasks.some(task => task.id === draft.taskId) ? draft.taskId : null };
    if (mode === "switch") {
      if (active && !data?.recovery) void send({ action: "switch", sessionId: active.id, expectedVersion: active.version, ...selection });
    } else if (!active) {
      void send({ action: "start", ...selection });
    }
  }

  function transition(action: "pause" | "resume" | "stop") {
    if (active) void send({ action, sessionId: active.id, expectedVersion: active.version });
  }

  const entrySelection = entryControls?.selection;
  const entryFocusReturn = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const trigger = entryFocusReturn.current;
    if (entrySelection || !trigger) return;
    const fallback = document.querySelector<HTMLButtonElement>("#today-resume-entry, #today-add-entry:not(:disabled)");
    const target = trigger.isConnected && !trigger.disabled ? trigger : fallback;
    if (target) {
      entryFocusReturn.current = null;
      target.focus();
    }
  }, [entrySelection, entryControls?.disabled, entryRecovery]);

  function closeEntry() {
    entryFocusReturn.current = entrySelection?.trigger ?? null;
    entryControls?.select(null);
  }

  const recovery = data?.recovery;
  const switchAction = useRef<HTMLButtonElement>(null);
  const addAction = useRef<HTMLButtonElement>(null);
  const canSwitch = projects.some(project => project.id !== active?.category.projectId);
  const primaryAction = <button ref={primary} type="button" className="today-primary"
    disabled={!available || !!recovery || (!active && !!mode)}
    onClick={() => active ? transition(!compact && paused ? "resume" : "stop") : start()}>
    {(active || defaultProject) && <span className={active && (compact || !paused) ? "today-stop-mark" : "today-start-mark"} aria-hidden="true" />}
    {active ? !compact && paused ? "Resume" : "Stop" : defaultProject ? "Start" : "Choose project"}
  </button>;
  const secondaryAction = active && !recovery && <button type="button" disabled={!available}
    onClick={() => transition(paused ? compact ? "resume" : "stop" : "pause")}>
    {compact && <span className={paused ? "today-start-mark" : "today-pause-mark"} aria-hidden="true" />}
    {paused ? compact ? "Resume" : "Stop" : "Pause"}
  </button>;
  const projectAction = (active ? canSwitch : !!defaultProject) && <button type="button"
    ref={switchAction} disabled={!available || !!mode || !!recovery}
    aria-expanded={!!mode} aria-keyshortcuts={compact ? "Meta+K" : undefined}
    onClick={event => openSelection(active ? "switch" : "start", event.currentTarget)}>
    {compact && <span className="today-row-symbol" aria-hidden="true">⇄</span>}
    {active ? "Switch project" : compact ? "Choose project" : "Project and details"}
    {compact && <kbd aria-hidden="true">⌘K</kbd>}
  </button>;

  return <div className="today-layout" data-compact={compact ? "" : undefined}
    onKeyDown={compact ? event => {
      if (event.defaultPrevented || !event.metaKey || event.altKey || event.ctrlKey || event.shiftKey || entrySelection) return;
      const action = event.key.toLowerCase() === "k" ? switchAction.current
        : event.key.toLowerCase() === "n" ? addAction.current : null;
      if (action && !action.disabled) {
        event.preventDefault();
        action.focus();
        action.click();
      }
    } : undefined}>
    <div>
      <section className="today-timer" aria-labelledby="tracking-state">
        <h2 className="today-eyebrow" id="tracking-state">
          {running && <span className="today-dot" aria-hidden="true" />}
          <span aria-live="polite">{!data ? "Timer" : recovery ? "Needs review" : paused ? "Paused"
            : active ? "Now tracking" : "Ready to track"}</span>
        </h2>
        <div className="today-timer-line">
          <Elapsed elapsedMs={data?.elapsedMs ?? 0} sampledAt={timer.sampledAt} running={running} />
          {!compact && primaryAction}
        </div>
        {active ? <>
          <p className="today-context">{context(active.category.projectId, active.category.clientId, active.category.taskId)}</p>
          {active.category.description && <p className="today-muted">{active.category.description}</p>}
        </> : defaultProject && <p className="today-context">{context(defaultProject.id, defaultProject.clientId, null)}</p>}
        {compact ? <div className="today-compact-controls">{primaryAction}{secondaryAction}</div>
          : <div className="today-actions">
            {secondaryAction}
            {active ? !recovery && projectAction : defaultProject && !mode && projectAction}
          </div>}
        {mode && draft && <form className="today-form" onSubmit={submitSelection}>
          <fieldset disabled={!available}>
            <legend>{mode === "switch" ? "Next session" : "Session details"}</legend>
            <div className="today-selection">
            <label><span id="today-project-label">Project</span>
              <Select aria-labelledby="today-project-label" ref={projectControl} required value={selectedProject?.id ?? ""}
                onValueChange={value => updateDraft({ projectId: value, taskId: null })}>
                <option value="">Choose a project</option>
                {sortedChoices.map(project => <option key={project.id} value={project.id}>
                  {context(project.id, project.clientId, null)}
                </option>)}
              </Select>
            </label>
            {tasks.length > 0 && <label><span id="today-task-label">Task (optional)</span>
              <Select aria-labelledby="today-task-label" value={tasks.some(task => task.id === draft.taskId) ? draft.taskId ?? "" : ""}
                onValueChange={value => updateDraft({ taskId: value || null })}>
                <option value="">No task</option>
                {tasks.map(task => <option key={task.id} value={task.id}>{task.name}</option>)}
              </Select>
            </label>}
            </div>
            {!choices.length && <p className="today-muted">Create or restore a project in Projects.</p>}
            <label>Description (optional)
              <textarea rows={2} maxLength={4000} value={draft.description}
                onChange={event => updateDraft({ description: event.target.value })} />
            </label>
            {sessionChanged && <div className="today-conflict">
              <p role="status">{active
                ? mode === "start"
                  ? "Another session started. You can use these details to switch projects."
                  : "The active session changed. Your next session details are still here."
                : "The previous session has ended. Your next session details are still here."}</p>
              <button ref={reviewSwitch} type="button" onClick={() => update({
                editor: { ...editor, mode: active ? "switch" : "start", sessionId: active?.id },
              })}>{active ? "Review switch from current session" : "Use details for a new session"}</button>
            </div>}
          </fieldset>
          <div className="today-actions">
            <button className="today-primary" type="submit" disabled={!available || !selectedProject || sessionChanged ||
              (mode === "switch" ? !active || !!recovery : !!active)}>
              {mode === "switch" ? "Switch" : "Start"}
            </button>
            <button className="today-cancel" type="button" disabled={pending || !!retry} onClick={closeSelection}>Cancel</button>
          </div>
        </form>}
        {active && recovery && <RecoveryForm key={active.id} minimumEndMs={recovery.minimumEndMs}
          disabled={!available} onStop={recoveryEndMs => void send({
            action: "stop", sessionId: active.id, expectedVersion: active.version, recoveryEndMs,
          })} />}
        {storageError && <p role="alert" className="today-feedback">Couldn’t update the timer draft on this Mac.</p>}
        <p role="status" className="today-feedback">{pending ? "Saving…" : (retry ? "This timer action needs confirmation. Retry to check its result." : sessionChanged ? "" : timer.message) || (disconnected && !local ? "Offline · Connect to control the timer" : "")}</p>
        {retry && !pending && <button ref={retryControl} type="button" disabled={pending || (!local && !online)}
          onClick={() => void send(retry.command, retry)}>Retry timer action</button>}
        {timer.readError && <div>
          <p role="status" className="today-feedback">{timer.readError}</p>
          <button type="button" disabled={pending || (!local && !online)}
            onClick={() => void timer.refresh()}>Reload timer</button>
        </div>}
      </section>
      {compact && <div className="today-compact-rows">
        {projectAction}
        {entryRecovery ? <button id="today-resume-entry" type="button" aria-haspopup="dialog"
          onClick={event => entryControls?.select({ trigger: event.currentTarget, recovery: entryRecovery })}>
          {entryRecovery.attempt ? "Resume pending entry save" : "Resume entry draft"}
        </button> : <TodayEntryAction buttonRef={addAction} label="Add time entry" />}
      </div>}
      {!compact && <section className="today-entries" aria-labelledby="today-entries">
        {entryRecovery && <div className="today-actions">
          <button id="today-resume-entry" type="button" aria-haspopup="dialog"
            onClick={event => entryControls?.select({ trigger: event.currentTarget, recovery: entryRecovery })}>
            {entryRecovery.attempt ? "Resume pending entry save" : "Resume entry draft"}
          </button>
        </div>}
        <header><h2 id="today-entries">Your day</h2>
          {hasDay && rows.length > 0 && <span className="today-muted">{rows.length} completed {rows.length === 1 ? "entry" : "entries"}</span>}
        </header>
        {rows.length ? <ul>
          {rows.map(({ entry, start, elapsed }) => {
            const name = context(entry.category.projectId, entry.category.clientId, entry.category.taskId);
            return <li key={entry.id}>
              <div className="today-entry-context">
                <button className="today-entry-open" type="button" aria-haspopup="dialog" disabled={!entryControls || !canWriteEntries || entryRecovery !== null}
                  onClick={event => entryControls?.select({ entry, trigger: event.currentTarget })}>
                  <strong>{entry.category.description || name}</strong>
                  {entry.category.description && <span className="today-muted">{name}</span>}
                  {entry.finalized && <span className="today-muted"> · Finalized</span>}
                </button>
              </div>
              <time className="today-muted" dateTime={new Date(start).toISOString()}>{formatTime(start, timeZone)}</time>
              <span className="today-entry-duration">{duration(elapsed)}</span>
            </li>;
          })}
        </ul> : <p className="today-muted today-empty">{hasDay ? "No entries today." : "Entries are unavailable for this day."}</p>}
      </section>}
    </div>
    <p className="today-visually-hidden" role="status">{entryFeedback}</p>
    {entrySelection && <EntryEditor catalog={catalog} timeZone={entrySelection.recovery?.timeZone ?? timeZone} selection={entrySelection}
      defaultProject={defaultProject} previousEnd={data?.entries.reduce((end, entry) =>
        Math.max(end, entry.segments.at(-1)?.endMs ?? 0), 0)}
      activeStart={active?.journal.openSinceMs ?? undefined}
      transport={transport} available={canWriteEntries} persistDraft={!!desktopDraftScope} onRecovery={updateEntryRecovery} onClose={closeEntry} onSaved={entry => {
        setEntryFeedback(entry.deleted ? "Entry deleted." : "Entry saved.");
        timer.acceptEntry(entry);
        closeEntry();
      }} />}
    {!compact && <aside className="today-summary" aria-label="Today summary">
      <dl>
        <div><dt>Tracked time</dt><dd>{hasDay ? duration(tracked) : "Unavailable"}</dd></div>
        <div><dt>Billable time</dt><dd>{hasDay ? duration(billable) : "Unavailable"}</dd></div>
        <div><dt>Estimated billable value</dt>{hasDay && values.length ? values.map(([currency, amount]) =>
          <dd key={currency}>{formatMinorUnits(amount, currency)}</dd>)
          : <dd className="today-unavailable">{hasDay ? <><span aria-hidden="true">—</span><span className="today-visually-hidden">No rated work</span></> : "Unavailable"}</dd>}
          {hasDay && unratedMs > 0 && <dd className="today-muted today-unrated">{duration(unratedMs)} unrated</dd>}</div>
      </dl>
    </aside>}
  </div>;
}

function RecoveryForm({ minimumEndMs, disabled, onStop }: {
  minimumEndMs: number;
  disabled: boolean;
  onStop: (endMs: number) => void;
}) {
  const [error, setError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("end")).trim();
    const endMs = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value) ? Date.parse(value) : NaN;
    if (!Number.isFinite(endMs) || endMs < minimumEndMs || new Date(endMs).toISOString().slice(0, 19) !== value.slice(0, 19)) {
      setError("Enter a UTC end time at or after the last recorded start.");
      return;
    }
    setError("");
    onStop(endMs);
  }
  return <form className="today-form" onSubmit={submit}>
    <p>The clock changed while tracking. Confirm the end time to save the entry.</p>
    <label>End time (UTC)
      <input name="end" defaultValue={new Date(Math.max(Date.now(), minimumEndMs)).toISOString()}
        required aria-invalid={!!error} aria-describedby={error ? "today-recovery-error" : undefined} />
    </label>
    {error && <p role="alert" id="today-recovery-error">{error}</p>}
    <button className="today-primary" disabled={disabled}>Save and stop</button>
  </form>;
}

export function TodayDate({ timeZone = "UTC" }: { timeZone?: string }) {
  const day = useTodayDate(timeZone);
  return <p className="today-eyebrow">{day && new Intl.DateTimeFormat(undefined, {
    weekday: "long", day: "numeric", month: "long", timeZone,
  }).format(day.startMs)}</p>;
}

export function TodayEntryAction({ buttonRef, label = "Add entry" }: { buttonRef?: Ref<HTMLButtonElement>; label?: string }) {
  const controls = useTodayEntryControls();
  return <button ref={buttonRef} id="today-add-entry" className="today-add" type="button" aria-haspopup="dialog" aria-keyshortcuts={buttonRef ? "Meta+N" : undefined} disabled={!controls || controls.disabled}
    onClick={event => controls?.select({ trigger: event.currentTarget })}>
    <span className="today-plus-mark" aria-hidden="true" /> {label}{buttonRef && <kbd aria-hidden="true">⌘N</kbd>}
  </button>;
}

export { TodayEntryControls } from "./entry-editor";
