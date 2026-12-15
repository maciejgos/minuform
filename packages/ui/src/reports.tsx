"use client";

import { Select } from "./select";

import type { CatalogSnapshot, TimerEntry, TimerTransport } from "@minuform/contracts";
import {
  currentReportMonth, reportLedger, reportReadWindows, reportTrend, summarizeReport,
  type ReportPeriod,
} from "@minuform/domain/report";
import { reportCsv } from "@minuform/domain/report-csv";
import { useEffect, useMemo, useRef, useState, type ComponentProps, type FormEvent } from "react";
import { AppShell } from "./app-shell";
import { formatMinorUnits } from "./billing";
import { useOnline } from "./connection";

type Snapshot = { entries: TimerEntry[]; period: ReportPeriod; read: TimerTransport["read"] };
type ReadError = { message: string; period: ReportPeriod; read: TimerTransport["read"] };

const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const fullDateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const formatPercent = new Intl.NumberFormat(undefined, { style: "percent" });

function duration(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (!minutes) return ms ? "<1m" : "0m";
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours}h`, minutes % 60 && `${minutes % 60}m`].filter(Boolean).join(" ");
}

async function readReport(read: TimerTransport["read"], period: ReportPeriod, signal: AbortSignal) {
  const entries = new Map<string, TimerEntry>();
  for (const window of reportReadWindows(period)) {
    signal.throwIfAborted();
    const result = await read(window);
    if ("error" in result) return result;
    for (const entry of result.entries) {
      if ((entries.get(entry.id)?.version ?? -1) <= entry.version) entries.set(entry.id, entry);
    }
  }
  return { entries: [...entries.values()] };
}

function Trend({ points, weekly, onWeekly }: {
  points: [string, number][];
  weekly: boolean;
  onWeekly: (weekly: boolean) => void;
}) {
  const peak = points.reduce((largest, [, ms]) => Math.max(largest, ms), 0);
  const step = Math.max(1, Math.ceil(peak / 3_600_000 / 4));
  const highest = points.findIndex(([, ms]) => ms === peak);
  const labels = new Set(Array.from({ length: 6 }, (_, index) => Math.round(index * (points.length - 1) / 5)));

  return <section className="reports-panel" aria-label="Hours over time">
    <header>
      <h2>Hours over time</h2>
      <div className="reports-toggle" role="group" aria-label="Trend interval">
        <button type="button" aria-pressed={!weekly} onClick={() => onWeekly(false)}>Day</button>
        <button type="button" aria-pressed={weekly} onClick={() => onWeekly(true)}>Week</button>
      </div>
    </header>
    <div className="reports-chart" aria-hidden="true">
      <div className="reports-axis">{[4, 3, 2, 1, 0].map(tick => <span key={tick}>{tick * step}h</span>)}</div>
      <div className="reports-plot">
        {points.map(([date, ms], index) => <div key={date} className="reports-column">
          <div className="reports-bar" data-peak={index === highest} style={{ height: `${ms / (step * 4 * 3_600_000) * 100}%` }} />
          {labels.has(index) && <span>{dateFormat.format(new Date(date))}</span>}
        </div>)}
      </div>
    </div>
    <details className="reports-data">
      <summary>View trend data</summary>
      <table>
        <thead><tr><th scope="col">{weekly ? "Week of" : "Date"}</th><th scope="col">Tracked time</th></tr></thead>
        <tbody>{points.map(([date, ms]) => <tr key={date}>
          <th scope="row"><time dateTime={date}>{fullDateFormat.format(new Date(date))}</time></th>
          <td>{duration(ms)}</td>
        </tr>)}</tbody>
      </table>
    </details>
  </section>;
}

function downloadCsv(filename: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  try {
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return "CSV download started.";
}

export function Reports({ catalog, transport, subscribe, local = false, offline = false, shell, saveCsv = downloadCsv }: {
  catalog: CatalogSnapshot;
  transport: Pick<TimerTransport, "read">;
  subscribe?: (refresh: () => void) => () => void;
  local?: boolean;
  offline?: boolean;
  shell?: Pick<ComponentProps<typeof AppShell>, "navigationMode" | "headingRef" | "workspaceAction">;
  saveCsv?: (filename: string, csv: string) => string | Promise<string>;
}) {
  const timeZone = catalog.timeZone ?? "UTC";
  const [now, setNow] = useState<number>();
  useEffect(() => { setNow(Date.now()); }, []);
  const month = useMemo(() => now === undefined ? undefined : currentReportMonth(now, timeZone), [now, timeZone]);
  const [chosenPeriod, setChosenPeriod] = useState<ReportPeriod>();
  const [periodError, setPeriodError] = useState(false);
  const period = chosenPeriod ?? month;
  const [clientId, setClient] = useState("");
  const [projectId, setProject] = useState("");
  const [weekly, setWeekly] = useState(false);
  const [group, setGroup] = useState<"project" | "client">("project");
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [failure, setFailure] = useState<ReadError>();
  const [attempt, retry] = useState(0);
  const [exporting, setExporting] = useState(false);
  const exportPending = useRef(false);
  const [exportFeedback, setExportFeedback] = useState<{ message: string; error?: boolean }>();
  const online = useOnline();
  const read = transport.read;

  useEffect(() => {
    if (!period) return;
    let pending: AbortController | undefined;
    const refresh = () => {
      pending?.abort();
      const request = new AbortController();
      pending = request;
      setFailure(undefined);
      void readReport(read, period, request.signal).then(result => {
        if (request.signal.aborted) return;
        if ("error" in result) setFailure({ period, read, message: result.error.message });
        else setSnapshot({ period, read, entries: result.entries });
      }).catch(() => {
        if (!request.signal.aborted) setFailure({ period, read, message: "Couldn’t load the report." });
      });
    };
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    const unsubscribe = subscribe?.(refresh);
    return () => {
      pending?.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      unsubscribe?.();
    };
  }, [period, read, subscribe, attempt]);

  const entries = snapshot?.period === period && snapshot?.read === read ? snapshot.entries : undefined;
  const error = failure?.period === period && failure?.read === read ? failure.message : undefined;
  const rows = useMemo(() => entries && period ? reportLedger(entries, {
    ...period, clientId, projectId,
  }, timeZone) : undefined, [entries, period, clientId, projectId, timeZone]);
  const report = useMemo(() => rows && summarizeReport(rows), [rows]);
  const points = useMemo(() => report && period ? reportTrend(period, report.byDate, weekly) : [],
    [report, period, weekly]);
  const names = useMemo(() => new Map(catalog.records.filter(record => record.kind !== "workspace_rate")
    .map(record => [record.id, record.name])), [catalog.records]);
  const clients = catalog.records.filter(record => record.kind === "client")
    .sort((a, b) => a.name.localeCompare(b.name));
  const projects = catalog.records.filter(record => record.kind === "project")
    .sort((a, b) => a.name.localeCompare(b.name));

  function changePeriod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const from = String(data.get("from"));
    const through = String(data.get("through"));
    setPeriodError(through < from);
    if (through < from) return;
    if (from !== period?.from || through !== period?.through) setChosenPeriod({ from, through });
  }

  const canExport = Boolean(rows && period && !error && !periodError && !exporting);

  async function exportCsv() {
    if (!canExport || !rows || !period || exportPending.current) return;
    exportPending.current = true;
    setExporting(true);
    setExportFeedback(undefined);
    try {
      const filename = `minuform-${period.from}-to-${period.through}.csv`;
      const message = await saveCsv(filename, reportCsv(rows, names, timeZone));
      setExportFeedback({ message });
    } catch {
      setExportFeedback({ message: "Couldn’t export the CSV. Try again.", error: true });
    } finally {
      exportPending.current = false;
      setExporting(false);
    }
  }

  return <AppShell {...shell} projectsLink destination="reports" headingAction={
    <button className="reports-export" type="button" aria-disabled={!canExport} onClick={() => void exportCsv()}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4" />
      </svg>
      Export CSV
    </button>
  }>
    <section className="reports" aria-label="Time report">
      {period && <div className="reports-filters">
        <form className="reports-filters" onSubmit={changePeriod} onChange={() => setPeriodError(false)}>
          <label>From<input type="date" name="from" min="1970-01-01" max="9999-12-31" required defaultValue={period.from} /></label>
          <label>Through<input type="date" name="through" min="1970-01-01" max="9999-12-31" required defaultValue={period.through}
            aria-invalid={periodError} aria-describedby={periodError ? "reports-period-error" : undefined} /></label>
          <button type="submit">Apply dates</button>
        </form>
        <label><span id="reports-client-label">Client</span><Select aria-labelledby="reports-client-label" value={clientId} onValueChange={value => setClient(value)}>
          <option value="">All clients</option>
          {clients.map(record => <option key={record.id} value={record.id}>{record.name}{record.archived ? " (archived)" : ""}</option>)}
        </Select></label>
        <label><span id="reports-project-label">Project</span><Select aria-labelledby="reports-project-label" value={projectId} onValueChange={value => setProject(value)}>
          <option value="">All projects</option>
          {projects.map(record => <option key={record.id} value={record.id}>{record.name}{record.archived ? " (archived)" : ""}</option>)}
        </Select></label>
      </div>}
      {exportFeedback && <p className="reports-export-feedback" role={exportFeedback.error ? "alert" : "status"}>{exportFeedback.message}</p>}
      {periodError && <p id="reports-period-error" role="alert">Choose an end date on or after the start date.</p>}
      {(offline || !online || catalog.offline) && <p role="status">{local ? "Offline · Showing entries saved on this Mac." : "Offline · The report may be out of date."}</p>}
      {error && <p role="status">{error} <button type="button" onClick={() => retry(value => value + 1)}>Retry</button></p>}
      {!report && !error && <p role="status">Loading report…</p>}
      {report && <>
        <dl className="reports-metrics">
          <div><dt>Total tracked</dt><dd>{duration(report.trackedMs)}</dd></div>
          <div><dt>Billable time</dt><dd>{duration(report.billableMs)}</dd>
            {report.trackedMs > 0 && <dd className="reports-note">{formatPercent.format(report.billableMs / report.trackedMs)} of tracked time</dd>}</div>
          <div><dt>Estimated value</dt>
            {report.amounts.size ? [...report.amounts].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) =>
              <dd key={currency}>{formatMinorUnits(amount, currency)}</dd>) : <dd className="reports-note">No rated billable time</dd>}
            {report.unratedMs > 0 && <dd className="reports-note">{duration(report.unratedMs)} unrated billable time</dd>}
          </div>
        </dl>
        {report.trackedMs === 0 ? <p className="reports-panel" role="status">No recorded time matches these dates and filters.</p>
          : <div className="reports-panels">
            <Trend points={points} weekly={weekly} onWeekly={setWeekly} />
            <section className="reports-panel" aria-label="Time breakdown">
              <header><h2>By {group}</h2><label><span id="reports-group-label">Group by</span><Select aria-labelledby="reports-group-label" value={group} onValueChange={value =>
                setGroup(value === "client" ? "client" : "project")}>
                <option value="project">Project</option><option value="client">Client</option>
              </Select></label></header>
              <ul className="reports-breakdown">
                {[...(group === "client" ? report.byClient : report.byProject)]
                  .sort(([idA, a], [idB, b]) => b - a || (idA ?? "").localeCompare(idB ?? "")).map(([id, ms], index) => <li key={id ?? "standalone"}>
                    <div><strong>{id === null ? "No client" : names.get(id) ?? (group === "client" ? "Client unavailable" : "Project unavailable")}</strong>
                      <span>{duration(ms)} · {formatPercent.format(ms / report.trackedMs)}</span></div>
                    <div className="reports-track" aria-hidden="true"><div data-peak={index === 0} style={{ width: `${ms / report.trackedMs * 100}%` }} /></div>
                  </li>)}
              </ul>
            </section>
          </div>}
      </>}
    </section>
  </AppShell>;
}
