"use client";

import { Select } from "./select";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CatalogFields, CatalogMutation, CatalogRecord, CatalogTransport, HourlyRate } from "@minuform/contracts";
import { hourlyRateDecimal } from "@minuform/domain/catalog";
import { CatalogEditor } from "./catalog-editor";
import { catalogCreateRetries } from "./catalog-create-retry";

type Editor = { record?: CatalogRecord; fields: CatalogFields };
type Pending = { body: CatalogMutation; key: string };
const newClient = { kind: "client", name: "", archived: false } as const;
const newProject = { kind: "project", name: "", archived: false, description: "", clientId: null, billable: true, rate: null } as const;

function formatRate(rate: HourlyRate) {
  const [whole, fraction] = hourlyRateDecimal(rate).split(".");
  const currencyFormat = new Intl.NumberFormat(undefined, { style: "currency", currency: rate.currency, currencyDisplay: "code" });
  if (!fraction) return `${currencyFormat.format(BigInt(whole))}/h`;
  const fractionFormat = new Intl.NumberFormat(undefined, { useGrouping: false, minimumIntegerDigits: fraction.length });
  const parts = currencyFormat.formatToParts(BigInt(whole));
  return `${parts.map(part => part.type === "fraction" ? fractionFormat.format(Number(fraction)) : part.value).join("")}/h`;
}

type CatalogSection = "project" | "client";

export function Projects({ transport, workspaceId, fixedSection }: {
  transport: CatalogTransport;
  workspaceId: string;
  fixedSection?: CatalogSection;
}) {
  const [records, setRecords] = useState<CatalogRecord[]>();
  const [preferredCurrency, setPreferredCurrency] = useState<string>();
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string>();
  const [editorError, setEditorError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState("");
  const [selectedSection, setSection] = useState<CatalogSection>("project");
  const section = fixedSection ?? selectedSection;
  const [archived, setArchived] = useState(false);
  const [editor, setEditor] = useState<Editor>();
  const [createConflict, setCreateConflict] = useState<{ clear: () => Promise<void> }>();
  const [confirmation, setConfirmation] = useState<CatalogRecord>();
  const confirmDialog = useRef<HTMLDialogElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const dialogTrigger = useRef<HTMLElement>(null);
  const pending = useRef<Pending>(undefined);
  const [createRetries] = useState(() => catalogCreateRetries(workspaceId));
  const inFlight = useRef(false);
  const writeGeneration = useRef(0);

  useEffect(() => {
    function refresh() {
      if (!inFlight.current) setReload(value => value + 1);
    }
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    const generation = writeGeneration.current;
    transport({ method: "GET" }).then(result => {
      if (disposed || inFlight.current || generation !== writeGeneration.current) return;
      if ("error" in result) setError(result.error.message);
      else {
        setRecords(result.records);
        setPreferredCurrency("preferredCurrency" in result ? result.preferredCurrency ?? undefined : undefined);
        setOffline("offline" in result && result.offline === true);
        setError(undefined);
      }
    }).catch(() => {
      if (!disposed && !inFlight.current && generation === writeGeneration.current) {
        setError("Couldn’t load the list. Check your connection and try again.");
      }
    });
    return () => { disposed = true; };
  }, [transport, reload]);

  useEffect(() => {
    const element = confirmDialog.current;
    if (confirmation) element?.showModal();
    return () => element?.close();
  }, [confirmation]);

  useLayoutEffect(() => {
    if (editor || confirmation || busy || !dialogTrigger.current) return;
    const trigger = dialogTrigger.current;
    dialogTrigger.current = null;
    (trigger.isConnected ? trigger : searchField.current)?.focus();
  }, [editor, confirmation, busy]);

  function open(trigger: HTMLElement, fields: CatalogFields, record?: CatalogRecord) {
    dialogTrigger.current = trigger;
    pending.current = undefined;
    setEditorError(undefined);
    setEditor({ fields, record });
  }

  async function save(fields: CatalogFields, record?: CatalogRecord) {
    if (inFlight.current || createConflict) return;
    inFlight.current = true;
    writeGeneration.current += 1;
    setBusy(true);
    setError(undefined);
    setEditorError(undefined);
    try {
      const create = !record && fields.kind !== "workspace_rate" ? await createRetries.begin(fields) : undefined;
      const previous = pending.current;
      const body = { ...fields, id: record?.id ?? create?.id ?? workspaceId, expectedVersion: record?.version ?? 0 };
      const key = create?.key ?? (previous && JSON.stringify(previous.body) === JSON.stringify(body) ? previous.key : crypto.randomUUID());
      pending.current = { body, key };
      const result = await transport({ method: "PUT", body, key });
      if ("error" in result) {
        let feedback = result.error.message;
        if (result.error.code === "stale_version") {
          if (create) setCreateConflict(create);
          setReload(value => value + 1);
          if (create) feedback = "An earlier save created this item. Close this dialog and edit the item from the list.";
          else if (editor || confirmation) feedback = "This item changed. Close this dialog and reopen it to review the latest version.";
        }
        (editor || confirmation ? setEditorError : setError)(feedback);
      } else {
        await create?.clear();
        setRecords(result.records);
        setMessage("archived" in fields && fields.archived ? `${fields.name} archived.`
          : record && "archived" in record && record.archived && "name" in fields ? `${fields.name} restored.` : "Changes saved.");
        setEditor(undefined);
        setConfirmation(undefined);
        pending.current = undefined;
      }
    } catch {
      (editor || confirmation ? setEditorError : setError)("Couldn’t save. Check your connection and try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const sorted = [...(records ?? [])].sort((a, b) => ("name" in a ? a.name : "").localeCompare("name" in b ? b.name : ""));
  const clients = sorted.filter(record => record.kind === "client");
  const allTasks = sorted.filter(record => record.kind === "task");
  const workspaceRate = sorted.find(record => record.kind === "workspace_rate");
  const search = query.trim().toLocaleLowerCase();
  const readOnly = offline || busy || !records;
  const rows = sorted.filter(record => record.kind === "project" || record.kind === "client")
    .filter(record => record.kind === section).map(record => {
    const client = record.kind === "project" ? clients.find(item => item.id === record.clientId) : undefined;
    const inactive = record.archived || !!client?.archived;
    const tasks = record.kind === "project" ? allTasks.filter(task => task.projectId === record.id
      && (archived ? inactive || task.archived : !task.archived)) : [];
    return { record, client, inactive, tasks };
  }).filter(({ record, client, inactive, tasks }) => {
    if (archived ? !inactive && !tasks.length : inactive) return false;
    return [record.name, client?.name, record.kind === "project" ? record.description : "", ...tasks.map(task => task.name)]
      .some(value => value?.toLocaleLowerCase().includes(search));
  });

  function actions(record: CatalogRecord) {
    if (!("archived" in record)) return null;
    return <div className="catalog-actions">
      <button disabled={readOnly} aria-label={`Edit ${record.name}`} onClick={event => open(event.currentTarget, record, record)}>Edit</button>
      <button disabled={readOnly} aria-label={`${record.archived ? "Restore" : "Archive"} ${record.name}`}
        onClick={event => {
          dialogTrigger.current = event.currentTarget;
          setEditorError(undefined);
          if (record.archived) void save({ ...record, archived: false }, record);
          else setConfirmation(record);
        }}>{record.archived ? "Restore" : "Archive"}</button>
    </div>;
  }

  return <section className="catalog" aria-label={fixedSection ? `Manage ${fixedSection}s` : "Manage projects and clients"}>
    <div className="catalog-toolbar">
      {!fixedSection && <div className="catalog-switch" role="group" aria-label="Manage">
        <button aria-pressed={section === "project"} onClick={() => setSection("project")}>Projects</button>
        <button aria-pressed={section === "client"} onClick={() => setSection("client")}>Clients</button>
      </div>}
      <button disabled={readOnly} className="catalog-primary" onClick={event => open(event.currentTarget, section === "project" ? newProject : newClient)}>
        {section === "project" ? "New project" : "New client"}
      </button>
    </div>
    <div className="catalog-toolbar catalog-filters">
      <input ref={searchField} type="search" aria-label={`Search ${section}s`} placeholder={`Search ${section}s…`} value={query} onChange={event => setQuery(event.target.value)} />
      <Select aria-label="Archive status" value={archived ? "archived" : "active"} onValueChange={value => setArchived(value === "archived")}>
        <option value="active">Active</option><option value="archived">Archived</option>
      </Select>
    </div>
    {offline && <p className="catalog-meta" role="status">Showing the last synced list. Connect and sign in to make changes.</p>}
    {error && <div role="alert" className="catalog-feedback">{error} <button disabled={busy} onClick={() => setReload(value => value + 1)}>Reload list</button></div>}
    <div role="status" className="catalog-announcement">{message}</div>
    {!records && !error && <p className="catalog-meta" role="status">Loading…</p>}
    {records && rows.length === 0 && <p className="catalog-empty">{search ? "No matches." : archived ? `No archived ${section}s.` : `No ${section}s yet.`}</p>}
    {rows.length > 0 && <ul className="catalog-list">
      {rows.map(({ record, client, inactive, tasks }) => {
        const rate = record.kind === "project" ? record.rate ?? workspaceRate?.rate : null;
        return <li key={record.id} className="catalog-item">
          <div className="catalog-row">
            <div className="catalog-name">
              <strong>{record.name}</strong>
              {record.kind === "project" && <span className="catalog-meta">{client?.name ?? "No client"}</span>}
              {record.kind === "project" && record.description && <span className="catalog-meta">{record.description}</span>}
              {inactive && <span className="catalog-meta">{record.archived ? "Archived" : "Client archived"}</span>}
            </div>
            {record.kind === "project" && <div className="catalog-rate">
              <span>{rate ? formatRate(rate) : "Unrated"}</span>
              <span className="catalog-meta">{rate && !record.rate ? "Workspace rate · " : ""}{record.billable ? "Billable by default" : "Non-billable by default"}</span>
            </div>}
            {(!archived || inactive) && actions(record)}
          </div>
          {record.kind === "project" && <details className="catalog-tasks">
            <summary>Tasks ({tasks.length})</summary>
            {tasks.length > 0 && <ul className="catalog-list">
              {tasks.map(task => <li className="catalog-task" key={task.id}>
                <span>{task.name}{task.archived && <span className="catalog-meta"> · Archived</span>}</span>{actions(task)}
              </li>)}
            </ul>}
            {!inactive && !archived && <button disabled={readOnly} onClick={event => open(event.currentTarget, {
              kind: "task", name: "", projectId: record.id, archived: false,
            })}>New task</button>}
            {!tasks.length && (inactive || archived) && <p className="catalog-meta">No tasks.</p>}
          </details>}
        </li>;
      })}
    </ul>}
    {!fixedSection && section === "project" && records && <div className="catalog-default">
      <span className="catalog-meta">Workspace rate {workspaceRate?.rate ? formatRate(workspaceRate.rate) : "not set"}</span>
      <button disabled={readOnly} onClick={event => open(event.currentTarget, workspaceRate ?? { kind: "workspace_rate", rate: null }, workspaceRate)}>Edit workspace rate</button>
    </div>}
    {editor && <CatalogEditor preferredCurrency={preferredCurrency} fields={editor.fields} clients={clients} close={() => {
      void createConflict?.clear();
      setCreateConflict(undefined);
      setEditor(undefined);
    }} saveDisabled={!!createConflict}
      busy={busy} error={editorError} save={fields => void save(fields, editor.record)} />}
    {confirmation && "name" in confirmation && <dialog ref={confirmDialog} className="catalog-dialog" aria-labelledby="archive-title"
      onCancel={event => { event.preventDefault(); if (!busy) setConfirmation(undefined); }}>
      <h2 id="archive-title">Archive {confirmation.name}?</h2>
      <p>{confirmation.kind === "client" ? "Its projects will also be unavailable for new tracking." : "It will be unavailable for new tracking."} Recorded work stays in your history.</p>
      {editorError && <p role="alert">{editorError}</p>}
      <div className="catalog-actions">
        <button autoFocus disabled={busy} onClick={() => setConfirmation(undefined)}>Cancel</button>
        <button className="catalog-primary" disabled={busy} onClick={() => void save({ ...confirmation, archived: true }, confirmation)}>
          {busy ? "Archiving…" : "Archive"}
        </button>
      </div>
    </dialog>}
  </section>;
}
