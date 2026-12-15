"use client";

import { Select } from "./select";

import type { CatalogRecord, CatalogSnapshot, EntryCommand, TimerEntry, TimerTransport } from "@minuform/contracts";
import { catalogAt, resolveHistoricalRate, resolveWorkCategory, sameRate } from "@minuform/domain/catalog";
import { allocateMinorUnits } from "@minuform/domain";
import { formatMinorUnits } from "./billing";
import { entrySegments } from "@minuform/domain/entry";
import { entryLocalTime, entryTimeChoices } from "@minuform/domain/local-day";
import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode,
} from "react";

type Selection = { trigger: HTMLButtonElement; entry?: TimerEntry; recovery?: EntryRecovery };
const EntryContext = createContext<{
  selection: Selection | null;
  select: (selection: Selection | null) => void;
  disabled: boolean;
  setDisabled: (disabled: boolean) => void;
} | null>(null);

export function TodayEntryControls({ children }: { children: ReactNode }) {
  const [selection, select] = useState<Selection | null>(null);
  const [disabled, setDisabled] = useState(true);
  return <EntryContext.Provider value={{ selection, select, disabled, setDisabled }}>{children}</EntryContext.Provider>;
}

export function useTodayEntryControls() {
  return useContext(EntryContext);
}

type TimeField = { local: string; choice?: number };
export function timeField(ms: number, zone: string): TimeField {
  return { local: entryLocalTime(ms, zone), choice: ms };
}

function EntryTimeInput({ label, value, choices, error, precise, onChange }: {
  label: "Start" | "End";
  value: TimeField;
  choices: ReturnType<typeof entryTimeChoices>;
  error?: string;
  precise?: boolean;
  onChange: (value: TimeField) => void;
}) {
  const [date, time = ""] = value.local.split("T");
  const minute = time.slice(0, 5);
  const message = error ?? (date && minute && !choices.length ? "This time does not exist in this time zone." : undefined);
  const id = label === "Start" ? "entry-start" : "entry-end";
  const describedBy = message ? `${id}-error` : undefined;
  return <div className="entry-time-field" role="group" aria-labelledby={`${id}-label`}>
    <span id={`${id}-label`}>{label}</span>
    <div className="entry-time-controls">
      <input id={`${id}-date`} type="date" required value={date} aria-label={`${label} date`}
        aria-invalid={!!message || undefined} aria-describedby={describedBy}
        onChange={event => onChange({ local: `${event.target.value}T${time}` })} />
      <input id={`${id}-time`} type="time" step={precise ? "0.001" : undefined} required value={precise ? time : minute} aria-label={`${label} time`}
        aria-invalid={!!message || undefined} aria-describedby={describedBy}
        onChange={event => onChange({ local: `${date}T${event.target.value}` })} />
    </div>
    {message && <p className="entry-error" id={`${id}-error`} role="status">{message}</p>}
    {choices.length > 1 && <label>{label} occurrence
      <Select aria-label={`${label} occurrence`} value={value.choice ?? ""} required
        onValueChange={choice => onChange({ ...value, choice: choice ? Number(choice) : undefined })}>
        <option value="">Choose an occurrence</option>
        {choices.map(({ ms, offset }, i) => <option key={ms} value={ms}>{i === 0 ? "First" : "Second"} occurrence (UTC{offset})</option>)}
      </Select>
    </label>}
  </div>;
}

function resolveTime(value: TimeField, choices: ReturnType<typeof entryTimeChoices>) {
  return choices.length === 1 ? choices[0].ms : choices.find(choice => choice.ms === value.choice)?.ms;
}

function clientIsActive(record: CatalogRecord | undefined) {
  return record?.kind === "client" && !record.archived;
}

type RatePreview = { projectId: string; startMs: number; rate: TimerEntry["category"]["rate"] };

type Attempt = { command: EntryCommand; key: string };
export type EntryRecovery = {
  attempt?: Attempt;
  timeZone: string;
  draft: {
    entry?: TimerEntry;
    start: TimeField;
    end: TimeField;
    projectId: string;
    taskId: string;
    description: string;
    billable?: boolean;
    repricePreview?: RatePreview;
  };
};
export function useEntryRecovery(workspaceId: string, desktopDraftScope?: string) {
  const recoveryKey = desktopDraftScope ? `minuform.entry-draft.v1.${desktopDraftScope}`
    : `minuform.entry-save.v1.${workspaceId}`;
  const [entryRecovery, setEntryRecovery] = useState<EntryRecovery | null>();
  useEffect(() => {
    try {
      const storage = desktopDraftScope ? localStorage : sessionStorage;
      const serialized = storage.getItem(recoveryKey);
      setEntryRecovery(serialized ? JSON.parse(serialized) as EntryRecovery : null);
    } catch {
      setEntryRecovery(null);
    }
  }, [desktopDraftScope, recoveryKey]);
  const updateEntryRecovery = useCallback((recovery: EntryRecovery | null) => {
    try {
      const storage = desktopDraftScope ? localStorage : sessionStorage;
      if (recovery) storage.setItem(recoveryKey, JSON.stringify(recovery));
      else storage.removeItem(recoveryKey);
    } catch {
      if (desktopDraftScope) return false;
    }
    setEntryRecovery(recovery);
    return true;
  }, [desktopDraftScope, recoveryKey]);
  return { entryRecovery, updateEntryRecovery };
}

type Project = Extract<CatalogRecord, { kind: "project" }>;
type Task = Extract<CatalogRecord, { kind: "task" }>;

export function EntryEditor({ catalog, timeZone, selection, defaultProject, previousEnd, activeStart,
  available, transport, onClose, onSaved, onRecovery, persistDraft = false, recovering = false }: {
  catalog: CatalogSnapshot;
  timeZone: string;
  selection: Selection;
  defaultProject?: Project;
  previousEnd?: number;
  activeStart?: number;
  available: boolean;
  transport: TimerTransport;
  onClose: () => void;
  onSaved: (entry: TimerEntry) => void;
  onRecovery: (recovery: EntryRecovery | null) => boolean;
  persistDraft?: boolean;
  recovering?: boolean;
}) {
  const restored = selection.recovery?.draft;
  const [entry, setEntry] = useState(restored?.entry ?? selection.entry);
  const [initialEnd] = useState(() => Math.floor(Math.min(Date.now(), activeStart ?? Infinity) / 60_000) * 60_000);
  const [start, setStart] = useState(() => restored?.start ?? timeField(entry?.segments[0]?.startMs ??
    Math.max(initialEnd - 900_000, Math.min(initialEnd - 60_000, previousEnd ?? 0)), timeZone));
  const [end, setEnd] = useState(() => restored?.end ?? timeField(entry?.segments.at(-1)?.endMs ?? initialEnd, timeZone));
  const [projectId, setProjectId] = useState(restored?.projectId ?? entry?.category.projectId ?? defaultProject?.id ?? "");
  const [taskId, setTaskId] = useState(restored?.taskId ?? entry?.category.taskId ?? "");
  const [description, setDescription] = useState(restored?.description ?? entry?.category.description ?? "");
  const [repricePreview, setRepricePreview] = useState(restored?.repricePreview);
  const [billable, setBillable] = useState<boolean | undefined>(restored ? restored.billable : entry?.category.billable);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(selection.recovery?.attempt);
  const [current, setCurrent] = useState<TimerEntry>();
  const [message, setMessage] = useState(selection.recovery?.attempt ? "Couldn’t confirm the save. Retry to check its result." : "");
  const [confirm, setConfirm] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const mounted = useRef(false);
  const confirmation = useRef<HTMLButtonElement>(null);
  const deleteAction = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const element = dialog.current;
    mounted.current = true;
    element?.showModal();
    return () => { mounted.current = false; element?.close(); };
  }, []);
  useEffect(() => {
    if (confirm) confirmation.current?.focus();
  }, [confirm]);

  const draft = useMemo(() => ({ entry, start, end, projectId, taskId, description, billable, repricePreview }),
    [entry, start, end, projectId, taskId, description, billable, repricePreview]);
  const previousDraft = useRef(draft);
  const [draftError, setDraftError] = useState(false);
  useLayoutEffect(() => {
    if (!persistDraft || draft === previousDraft.current || uncertain) return;
    if (onRecovery({ timeZone, draft })) {
      previousDraft.current = draft;
      setDraftError(false);
    } else {
      setDraftError(true);
    }
  }, [draft, onRecovery, persistDraft, timeZone, uncertain]);

  function closeEditor() {
    if (persistDraft && !uncertain && !onRecovery(null)) {
      setDraftError(true);
      return;
    }
    dialog.current?.close();
    onClose();
  }

  function cancelDelete() {
    setConfirm(false);
    requestAnimationFrame(() => deleteAction.current?.focus());
  }

  const startChoices = entryTimeChoices(start.local, timeZone);
  const endChoices = entryTimeChoices(end.local, timeZone);
  const startMs = resolveTime(start, startChoices);
  const endMs = resolveTime(end, endChoices);
  const segments = startMs === undefined || endMs === undefined ? undefined : entrySegments(entry?.segments, startMs, endMs);
  const now = Date.now();
  const startError = startMs !== undefined && startMs > now && startMs !== entry?.segments[0]?.startMs
    ? "Start can’t be in the future." : undefined;
  const endError = endMs !== undefined && endMs > now && endMs !== entry?.segments.at(-1)?.endMs
    ? "End can’t be in the future."
    : startMs !== undefined && endMs !== undefined && !segments
      ? endMs <= startMs ? "End must be after Start."
        : "Keep the start and end within the first and last work segments." : undefined;
  const validInterval = !!segments && !startError && !endError;
  const durationMs = (validInterval ? segments : undefined)?.reduce((sum, segment) => sum + segment.endMs - segment.startMs, 0);
  const revisions = catalog.revisions ?? catalog.records;
  const historical = catalogAt(revisions, startMs ?? -Infinity);
  const projects = catalog.records.filter((record): record is Project => {
    if (record.kind !== "project") return false;
    const project = historical.get(record.id);
    if (project?.kind !== "project" || project.archived) return record.id === projectId;
    if (project.clientId === null) return true;
    const client = historical.get(project.clientId);
    return record.id === projectId || clientIsActive(client);
  });
  const tasks = catalog.records.filter((record): record is Task => {
    if (record.kind !== "task" || record.projectId !== projectId) return false;
    const task = historical.get(record.id);
    return record.id === taskId || (task?.kind === "task" && !task.archived);
  });
  const sameAssignment = entry && projectId === entry.category.projectId && (taskId || null) === entry.category.taskId
    && startMs === entry.segments[0]?.startMs;
  const category = sameAssignment ? entry.category
    : resolveWorkCategory(revisions, startMs ?? -Infinity, projectId, taskId || null);
  const isBillable = billable ?? category?.billable ?? false;
  const savedRate = entry ? entry.category.rate : category?.rate ?? null;
  const historicalRate = entry && startMs !== undefined ? resolveHistoricalRate(revisions, startMs, projectId) : undefined;
  const canReprice = isBillable && validInterval && category && historicalRate !== undefined && !sameRate(savedRate, historicalRate);
  const repricing = !!(canReprice && repricePreview && repricePreview.projectId === projectId &&
    repricePreview.startMs === startMs && sameRate(repricePreview.rate, historicalRate));
  const billingRate = repricing ? historicalRate : savedRate;
  const billableAmount = durationMs !== undefined && billingRate
    ? allocateMinorUnits([durationMs], billingRate.hourlyMinor)[0] : undefined;
  function describeRate(rate: TimerEntry["category"]["rate"]) {
    return rate ? `${formatMinorUnits(BigInt(rate.hourlyMinor), rate.currency)}/h` : "Unrated";
  }
  const readOnly = !!entry?.finalized;
  const projectAtStart = historical.get(projectId);
  const taskAtStart = historical.get(taskId);
  const showAssignmentError = !readOnly && validInterval && !category;
  const projectError = showAssignmentError && !projects.length
    ? "No projects are available for this start time. Try a different start time."
    : showAssignmentError && projectId && projectAtStart?.kind !== "project"
      ? "This project hadn’t been created yet. Choose another project or a later start time."
      : showAssignmentError && projectAtStart?.kind === "project" && projectAtStart.archived
        ? "This project was archived at the start time. Choose another project or a different start time."
        : showAssignmentError && projectAtStart?.kind === "project" && projectAtStart.clientId !== null &&
            !clientIsActive(historical.get(projectAtStart.clientId))
          ? "This project’s client was unavailable at the start time. Choose another project or a different start time."
          : undefined;
  const taskError = showAssignmentError && !projectError && taskId
    ? taskAtStart?.kind !== "task"
      ? "This task hadn’t been created yet. Choose another task or select No task."
      : taskAtStart.archived
        ? "This task was archived at the start time. Choose another task or select No task."
        : "This task belongs to another project. Choose another task or select No task."
    : undefined;

  async function save(attempt: Attempt) {
    if (saving.current || !available) return;
    if (!onRecovery({ attempt, timeZone, draft })) {
      setDraftError(true);
      return;
    }
    setDraftError(false);
    saving.current = true;
    setPending(true);
    setMessage("");
    try {
      const result = await transport.execute(attempt.command, attempt.key);
      if (persistDraft && !mounted.current) return;
      if ("error" in result) {
        if (result.error.code === "unauthenticated") {
          setUncertain(attempt);
          setMessage("Sign in again, then retry to check this save.");
          return;
        }
        if (!onRecovery(persistDraft ? { timeZone, draft } : null)) {
          setDraftError(true);
          setUncertain(attempt);
          return;
        }
        setUncertain(undefined);
        setCurrent(result.error.current);
        setMessage(result.error.message);
      } else if (result.entry) {
        if (!onRecovery(null)) {
          setDraftError(true);
          setUncertain(attempt);
          return;
        }
        dialog.current?.close();
        onSaved(result.entry);
      } else {
        throw new Error("Missing entry result");
      }
    } catch {
      setUncertain(attempt);
      setMessage("Couldn’t confirm the save. Retry to check its result.");
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (startMs === undefined || endMs === undefined || !validInterval || !category || pending || uncertain || current || readOnly) return;
    const details = { projectId, taskId: taskId || null, description, startMs, endMs, billable: isBillable };
    const command: EntryCommand = entry ? { action: "edit_entry", entryId: entry.id, expectedVersion: entry.version, ...details,
      ...(repricing && { reprice: historicalRate }) }
      : { action: "add_entry", ...details };
    void save({ command, key: crypto.randomUUID() });
  }

  const title = recovering ? (entry ? "Resolve entry conflict" : "Recover time") : entry ? readOnly ? "View entry" : "Edit entry" : "Add entry";
  const draftDisabled = pending || !!uncertain || readOnly || confirm;
  return <dialog ref={dialog} className="entry-panel" aria-labelledby="entry-editor-title" onCancel={event => {
    event.preventDefault();
    if (!pending) {
      if (confirm) cancelDelete();
      else closeEditor();
    }
  }}>
    <header className="entry-panel-header">
      <h2 id="entry-editor-title">{title}</h2>
      <p className="today-muted">Workspace time · {timeZone}{readOnly ? " · Finalized" : ""}</p>
      {!recovering && timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone &&
        <p className="today-muted">Change the time zone in Settings → Workspace defaults.</p>}
    </header>
    <form className="today-form entry-form" aria-busy={pending} onSubmit={submit}>
      <fieldset disabled={draftDisabled}>
        <div className="entry-times">
          <EntryTimeInput label="Start" precise={recovering || !!entry} value={start} choices={startChoices} error={readOnly ? undefined : startError} onChange={setStart} />
          <EntryTimeInput label="End" precise={recovering || !!entry} value={end} choices={endChoices} error={readOnly ? undefined : endError} onChange={setEnd} />
        </div>
        <label>Project
          <Select aria-label="Project" required value={projectId} aria-invalid={!!projectError || undefined}
            aria-describedby={projectError ? "entry-project-error" : undefined} onValueChange={value => {
            setProjectId(value);
            setTaskId("");
            setBillable(undefined);
          }}>
            <option value="">Choose a project</option>
            {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
          </Select>
        </label>
        {projectError && <p className="entry-error entry-assignment-error" id="entry-project-error" role="status">{projectError}</p>}
        {(tasks.length > 0 || taskId) && <label>Task (optional)
          <Select aria-label="Task" value={taskId} aria-invalid={!!taskError || undefined}
            aria-describedby={taskError ? "entry-task-error" : undefined} onValueChange={value => setTaskId(value)}>
            <option value="">No task</option>
            {taskId && !tasks.some(task => task.id === taskId) && <option value={taskId}>Unavailable task</option>}
            {tasks.map(task => <option key={task.id} value={task.id}>{task.name}</option>)}
          </Select>
        </label>}
        {taskError && <p className="entry-error entry-assignment-error" id="entry-task-error" role="status">{taskError}</p>}
        <label>Description (optional)
          <textarea rows={2} maxLength={4000} value={description} onChange={event => setDescription(event.target.value)} />
        </label>
        <label className="entry-billable"><input type="checkbox" checked={isBillable}
          onChange={event => setBillable(event.target.checked)} /> Billable</label>
      </fieldset>
      <p className="entry-duration">Duration <strong>{durationMs === undefined ? "—"
        : `${Math.floor(durationMs / 3_600_000)}h ${Math.floor(durationMs / 60_000) % 60}m${durationMs % 60_000 >= 1000 ? ` ${Math.floor(durationMs / 1000) % 60}s` : ""}`}</strong></p>
      {isBillable && category && <p className="entry-duration">{entry && !repricing ? "Saved rate" : "Rate"} <strong>{describeRate(billingRate ?? null)}</strong></p>}
      {isBillable && billingRate && billableAmount !== undefined && <p className="entry-duration">
        Billable amount <strong>{formatMinorUnits(billableAmount, billingRate.currency)}</strong></p>}
      {canReprice && !readOnly && <label className="entry-billable">
        <input type="checkbox" checked={repricing} disabled={draftDisabled || !!current}
          onChange={event => setRepricePreview(event.target.checked && startMs !== undefined
            ? { projectId, startMs, rate: historicalRate } : undefined)} />
        Use historical rate for this start time · {describeRate(historicalRate)}
      </label>}
      {canReprice && repricePreview && !repricing && <p role="status">The rate preview changed. Review it before applying it.</p>}
      {recovering && <p className="today-muted">{entry
        ? "The draft stays on this Mac until the save syncs."
        : "Save the interval you want to keep. Time trimmed from this segment will be discarded after it syncs."}</p>}
      {!readOnly && !available && <p className="entry-error">Connect to save changes.</p>}
      {draftError && <p className="entry-error" role="alert">Couldn’t update the recovery draft on this Mac.</p>}
      {message && <p className="entry-error" role="alert">{message}</p>}
      {current && <section className="entry-confirm" aria-label="Current saved version">
        <p>{current.deleted ? "Deleted version" : "Saved version"} {current.version} · {current.category.description || "No description"} · {current.category.billable ? "Billable" : "Non-billable"}</p>
        <p>{entryLocalTime(current.segments[0].startMs, timeZone).replace("T", " ")} – {entryLocalTime(current.segments.at(-1)!.endMs, timeZone).replace("T", " ")}</p>
        <p>{catalog.records.flatMap(record => (record.kind === "project" && record.id === current.category.projectId) ||
          (record.kind === "task" && record.id === current.category.taskId) ? [record.name] : []).join(" · ") || "Project unavailable"}</p>
        {!current.deleted && !current.finalized && <button type="button" onClick={() => {
          setEntry(current); setCurrent(undefined); setConfirm(false); setMessage("");
        }}>Keep my draft and use this version</button>}
      </section>}
      {confirm && !uncertain && entry && !current && <section className="entry-confirm" aria-label="Confirm deletion">
        <p>Delete this entry from your work record?</p>
        <div className="today-actions">
          <button type="button" disabled={pending || !available} onClick={() => void save({
            command: { action: "delete_entry", entryId: entry.id, expectedVersion: entry.version }, key: crypto.randomUUID(),
          })}>Confirm delete</button>
          <button ref={confirmation} type="button" disabled={pending} onClick={cancelDelete}>Keep entry</button>
        </div>
      </section>}
      <div className="today-actions entry-footer">
        {uncertain ? <button className="today-primary" type="button" disabled={pending || !available}
          onClick={() => void save(uncertain)}>{pending ? "Checking…" : "Retry save"}</button>
          : !readOnly && !confirm && <button className="today-primary" type="submit"
            disabled={!available || pending || !validInterval || !category || !!current}>{pending ? "Saving…" : recovering ? "Save for sync" : "Save entry"}</button>}
        <button type="button" disabled={pending} onClick={closeEditor}>{readOnly || uncertain ? "Close" : "Cancel"}</button>
        {entry && !recovering && !readOnly && !confirm && !uncertain && <button ref={deleteAction} type="button" className="entry-delete"
          disabled={!available || pending || !!current} onClick={() => setConfirm(true)}>Delete entry</button>}
      </div>
    </form>
  </dialog>;
}
