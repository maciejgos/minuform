"use client";

import { Select } from "./select";

import type { CatalogSnapshot, TimerDayResult, TimerEntry, TimerTransport } from "@minuform/contracts";
import { entryLocalTime, localMonthRange, splitWorkByDate } from "@minuform/domain/local-day";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useOnline } from "./connection";
import { EntryEditor, useEntryRecovery, useTodayEntryControls } from "./entry-editor";

type Read = Extract<TimerDayResult, { entries: TimerEntry[] }>;
type Row = { entry: TimerEntry; title: string; context: string; start: number; end: number; elapsed: number };

function duration(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (!minutes) return ms ? "<1m" : "0m";
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours}h`, minutes % 60 && `${minutes % 60}m`].filter(Boolean).join(" ");
}

function groupEntries(entries: TimerEntry[], catalog: CatalogSnapshot, month: string,
  range: ReturnType<typeof localMonthRange>, query: string, project: string, billing: string) {
  const names = new Map(catalog.records.filter(record => record.kind !== "workspace_rate").map(record => [record.id, record.name]));
  const groups = new Map<string, Row[]>();
  const timeZone = catalog.timeZone ?? "UTC";

  for (const entry of entries) {
    const { category } = entry;
    if (entry.deleted || (project && category.projectId !== project) ||
      (billing && category.billable !== (billing === "billable"))) continue;
    const context = [names.get(category.clientId ?? ""), names.get(category.projectId) ?? "Project",
      names.get(category.taskId ?? "")].filter(Boolean).join(" / ");
    if (![category.description, context].some(text => text.toLocaleLowerCase().includes(query))) continue;

    const clipped = entry.segments.map(segment => ({
      startMs: Math.max(segment.startMs, range.startMs), endMs: Math.min(segment.endMs, range.endMs),
    })).filter(segment => segment.endMs > segment.startMs);
    const slices = [...splitWorkByDate(clipped, timeZone)];
    const first = entry.segments[0];
    if (first && entry.segments.every(segment => segment.startMs === segment.endMs)) {
      slices.push({ ...first, date: entryLocalTime(first.startMs, timeZone).slice(0, 10) });
    }
    const rows = new Map<string, Row>();
    for (const { date, startMs, endMs } of slices) {
      if (date.slice(0, 7) !== month) continue;
      const row = rows.get(date);
      if (row) {
        row.end = endMs;
        row.elapsed += endMs - startMs;
      } else {
        rows.set(date, { entry, title: category.description || names.get(category.projectId) || "Project",
          context, start: startMs, end: endMs, elapsed: endMs - startMs });
      }
    }
    for (const [date, row] of rows) {
      const group = groups.get(date) ?? [];
      group.push(row);
      groups.set(date, group);
    }
  }

  return [...groups].sort(([a], [b]) => b.localeCompare(a)).map(([date, rows]) => ({
    date, rows: rows.sort((a, b) => a.start - b.start || a.entry.id.localeCompare(b.entry.id)),
  }));
}

export function History({ workspaceId, catalog, transport, offline = false, subscribe, desktopDraftScope }: {
  workspaceId: string;
  catalog: CatalogSnapshot;
  transport: TimerTransport;
  offline?: boolean;
  desktopDraftScope?: string;
  subscribe?: (refresh: () => void) => () => void;
}) {
  const timeZone = catalog.timeZone ?? "UTC";
  const online = useOnline();
  const disconnected = offline || !online || !!catalog.offline;
  const [now, setNow] = useState<number>();
  useEffect(() => { setNow(Date.now()); }, []);
  const currentMonth = now === undefined ? "" : entryLocalTime(now, timeZone).slice(0, 7);
  const [selectedMonth, setMonth] = useState("");
  const month = selectedMonth || currentMonth;
  const [year, monthNumber] = month.split("-");
  const range = useMemo(() => month ? localMonthRange(month, timeZone) : undefined, [month, timeZone]);
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("");
  const [billing, setBilling] = useState("");
  const [snapshot, setSnapshot] = useState<{ range: typeof range; data: Read }>();
  const [failure, setFailure] = useState<{ range: typeof range; message: string }>();
  const request = useRef(0);

  const refresh = useCallback(async () => {
    if (!range) return;
    const generation = ++request.current;
    try {
      const result = await transport.read(range);
      if (generation !== request.current) return;
      if ("error" in result) setFailure({ range, message: result.error.message });
      else {
        setSnapshot({ range, data: result });
        setFailure(undefined);
      }
    } catch {
      if (generation === request.current) setFailure({ range, message: "Couldn’t load entries." });
    }
  }, [range, transport]);

  useEffect(() => {
    const update = () => void refresh();
    update();
    window.addEventListener("focus", update);
    window.addEventListener("online", update);
    const unsubscribe = subscribe?.(update);
    return () => {
      request.current++;
      window.removeEventListener("focus", update);
      window.removeEventListener("online", update);
      unsubscribe?.();
    };
  }, [refresh, subscribe]);

  const data = snapshot?.range === range ? snapshot?.data : undefined;
  const error = failure?.range === range ? failure?.message : undefined;
  const controls = useTodayEntryControls();
  const setDisabled = controls?.setDisabled;
  const selection = controls?.selection;
  const { entryRecovery, updateEntryRecovery } = useEntryRecovery(workspaceId, desktopDraftScope);
  const canWriteEntries = !!desktopDraftScope || !disconnected;
  const canEdit = !!data && canWriteEntries && entryRecovery === null;
  useEffect(() => { setDisabled?.(!canEdit); }, [canEdit, setDisabled]);

  const search = useRef<HTMLInputElement>(null);
  const focusReturn = useRef<HTMLButtonElement>(null);
  const [feedback, setFeedback] = useState("");
  useLayoutEffect(() => {
    if (selection || !focusReturn.current) return;
    const trigger = focusReturn.current;
    (trigger.isConnected && !trigger.disabled ? trigger : search.current)?.focus();
    focusReturn.current = null;
  }, [selection]);

  function close() {
    focusReturn.current = selection?.trigger ?? null;
    controls?.select(null);
  }

  const groups = useMemo(() => data && range ? groupEntries(data.entries, catalog, month, range,
    query.trim().toLocaleLowerCase(), project, billing) : [], [data, range, catalog, month, query, project, billing]);
  const projects = catalog.records.filter(record => record.kind === "project")
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const activeClients = new Set(catalog.records.filter(record => record.kind === "client" && !record.archived)
    .map(record => record.id));
  const eligible = projects.filter(record => !record.archived && (!record.clientId || activeClients.has(record.clientId)));
  const defaultProject = data?.recentProjectIds.map(id => eligible.find(record => record.id === id)).find(Boolean)
    ?? eligible.find(record => record.id === catalog.firstProjectId)
    ?? (eligible.length === 1 ? eligible[0] : undefined);
  const formatTime = useMemo(() => new Intl.DateTimeFormat(undefined, {
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }), [timeZone]);
  const formatOffset = useMemo(() => new Intl.DateTimeFormat("en", { timeZone, timeZoneName: "shortOffset" }), [timeZone]);
  function offset(ms: number) {
    return formatOffset.formatToParts(ms).find(part => part.type === "timeZoneName")?.value;
  }
  function interval(start: number, end: number) {
    const startOffset = offset(start);
    const endOffset = offset(end);
    return startOffset === endOffset ? `${formatTime.format(start)} – ${formatTime.format(end)}`
      : `${formatTime.format(start)} ${startOffset} – ${formatTime.format(end)} ${endOffset}`;
  }
  const formatDate = useMemo(() => new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }), []);
  const formatMonth = useMemo(() => new Intl.DateTimeFormat(undefined, { month: "long", timeZone: "UTC" }), []);
  const latestYear = Number(currentMonth.slice(0, 4));

  return <section className="history" aria-label="Recorded work">
    <div className="history-filters">
      <input ref={search} type="search" aria-label="Search entries" placeholder="Search entries…"
        value={query} onChange={event => setQuery(event.target.value)} />
      <div className="history-period" role="group" aria-label="Date filter">
        <Select aria-label="Month" disabled={!month} value={monthNumber ?? ""}
          onValueChange={value => setMonth(`${year}-${value}`)}>
          {Array.from({ length: 12 }, (_, index) => <option key={index} value={String(index + 1).padStart(2, "0")}>
            {formatMonth.format(Date.UTC(2020, index, 1))}
          </option>)}
        </Select>
        <Select aria-label="Year" disabled={!month} value={year}
          onValueChange={value => setMonth(`${value}-${monthNumber}`)}>
          {Array.from({ length: Math.max(0, latestYear - 1969) }, (_, index) =>
            <option key={index} value={latestYear - index}>{latestYear - index}</option>)}
        </Select>
      </div>
      <Select aria-label="Project" value={project} onValueChange={value => setProject(value)}>
        <option value="">All projects</option>
        {projects.map(record => <option key={record.id} value={record.id}>{record.name}{record.archived ? " (archived)" : ""}</option>)}
      </Select>
      <Select aria-label="Billable status" value={billing} onValueChange={value => setBilling(value)}>
        <option value="">All billing states</option>
        <option value="billable">Billable</option>
        <option value="nonbillable">Non-billable</option>
      </Select>
    </div>
    {entryRecovery && <button className="today-add" type="button" aria-haspopup="dialog"
      onClick={event => controls?.select({ trigger: event.currentTarget, recovery: entryRecovery })}>
      {entryRecovery.attempt ? "Resume pending entry save" : "Resume entry draft"}
    </button>}
    {error && <p role="status">{error} <button type="button" onClick={() => void refresh()}>Retry</button></p>}
    {disconnected && <p role="status">{canWriteEntries ? "Offline · Work stays on this Mac" : "Changes are unavailable offline."}</p>}
    <p className="today-visually-hidden" role="status">{feedback}</p>
    {!data && !error && <p className="history-empty" role="status">Loading entries…</p>}
    {data && !groups.length && <p className="history-empty" role="status">
      {query.trim() || project || billing ? "No entries match these filters." : "No recorded entries this month."}
    </p>}
    {groups.map(({ date, rows }) => <section key={date} className="history-group" aria-labelledby={`history-${date}`}>
      <header>
        <h2 id={`history-${date}`}><time dateTime={date}>{formatDate.format(new Date(date))}</time></h2>
        <span>{duration(rows.reduce((total, row) => total + row.elapsed, 0))} recorded</span>
      </header>
      <ul>
        {rows.map(({ entry, title, context, start, end, elapsed }) =>
          <li key={entry.id} data-billable={entry.category.billable}>
            <span className="history-interval">{interval(start, end)}</span>
            <div className="history-context">
              <strong>{title}</strong>
              <span>{context}</span>
            </div>
            <span className="history-duration">{duration(elapsed)}</span>
            <span className="history-states"><span data-billable={entry.category.billable}>
              {entry.category.billable ? "Billable" : "Non-billable"}
            </span>{entry.finalized && <span>Finalized</span>}</span>
            <button type="button" className="history-open" disabled={!canEdit} aria-haspopup="dialog"
              aria-label={`Open entry: ${title}, ${formatTime.format(start)}`}
              onClick={event => controls?.select({ trigger: event.currentTarget, entry })}>⋯</button>
          </li>)}
      </ul>
    </section>)}
    {selection && <EntryEditor catalog={catalog} timeZone={selection.recovery?.timeZone ?? timeZone}
      selection={selection} defaultProject={defaultProject} activeStart={data?.active?.journal.openSinceMs ?? undefined}
      available={canWriteEntries} persistDraft={!!desktopDraftScope} transport={transport} onRecovery={updateEntryRecovery}
      onClose={close} onSaved={entry => {
        setFeedback(entry.deleted ? "Entry deleted." : "Entry saved.");
        setSnapshot(current => current && ({ ...current, data: {
          ...current.data, entries: [...current.data.entries.filter(item => item.id !== entry.id), ...(entry.deleted ? [] : [entry])],
        } }));
        close();
        void refresh();
      }} />}
  </section>;
}
