"use client";

import type { CatalogRecord, CatalogTransport, FirstProjectMutation } from "@minuform/contracts";
import { currencyPlaces, decimalSeparator, parseHourlyMinor } from "@minuform/domain/catalog";
import { deviceCurrency } from "@minuform/domain/device-currency";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

type Project = Extract<CatalogRecord, { kind: "project" }>;
type Client = Extract<CatalogRecord, { kind: "client" }>;
type SetupCatalog = { records: CatalogRecord[]; offline?: boolean } | { message: string };

export function FirstProjectGate({ transport, children, accountControls, onComplete, offline, initialCatalog, today = true }: {
  transport: CatalogTransport;
  children: (selected?: Project, clientName?: string) => ReactNode;
  accountControls?: ReactNode;
  onComplete?: () => void;
  offline?: boolean;
  initialCatalog?: SetupCatalog;
  today?: boolean;
}) {
  const [loaded, setLoaded] = useState<SetupCatalog>();
  const [attempt, setAttempt] = useState(0);
  const [preferredProjectId, setPreferredProjectId] = useState<string>();
  const revision = useRef(0);
  const result = loaded ?? initialCatalog;
  const records = result && "records" in result ? result.records : undefined;
  const projects = records?.filter((record): record is Project => record.kind === "project") ?? [];
  const onboarded = projects.length > 0;
  const settingUp = !!result && "records" in result && !result.offline && !onboarded;
  const hasInitialCatalog = !!initialCatalog && "records" in initialCatalog;

  useEffect(() => {
    let active = true;
    async function load() {
      const current = ++revision.current;
      try {
        const response = await transport({ method: "GET" });
        if (!active || current !== revision.current) return;
        if ("records" in response) {
          setLoaded(response);
        } else if (!onboarded) {
          setLoaded({ message: response.error.message });
        }
      } catch {
        if (active && current === revision.current && !onboarded) {
          setLoaded({ message: "Couldn’t load your projects. Check your connection and try again." });
        }
      }
    }

    // The setup draft stays mounted across connectivity changes. Its save
    // checks for a competing project against the server catalog.
    if (!settingUp && (!hasInitialCatalog || attempt > 0) && (today || !onboarded)) void load();
    if (onboarded && today) {
      window.addEventListener("focus", load);
      window.addEventListener("online", load);
    }
    return () => {
      active = false;
      window.removeEventListener("focus", load);
      window.removeEventListener("online", load);
    };
  }, [transport, attempt, today, offline, hasInitialCatalog, onboarded, settingUp]);

  if (onboarded) {
    const activeClients = new Map(records?.filter((record): record is Client => record.kind === "client" && !record.archived)
      .map(record => [record.id, record.name]));
    const activeProjects = projects.filter(project => !project.archived
      && (project.clientId === null || activeClients.has(project.clientId)));
    const selected = activeProjects.find(project => project.id === preferredProjectId)
      ?? (activeProjects.length === 1 ? activeProjects[0] : undefined);
    return children(selected, selected?.clientId ? activeClients.get(selected.clientId) : undefined);
  }
  if (offline && (!result || "message" in result)) return children();
  if (!result || "message" in result || result.offline) {
    return <SetupFrame title="First project" accountControls={accountControls}>
      {!result ? <p role="status">Loading your workspace…</p> : <>
        <p role="status">{"message" in result ? result.message : "Connect to check your workspace."}</p>
        <button type="button" onClick={() => setAttempt(value => value + 1)}>Try again</button>
      </>}
    </SetupFrame>;
  }

  return <FirstProjectForm
    clients={result.records.filter((record): record is Client => record.kind === "client" && !record.archived)}
    transport={transport} accountControls={accountControls} offline={offline}
    finish={(catalog, projectId) => {
      revision.current += 1;
      setLoaded({ records: catalog });
      setPreferredProjectId(projectId);
      onComplete?.();
    }}
  />;
}

function SetupFrame({ title, children, accountControls }: {
  title: string;
  children: ReactNode;
  accountControls?: ReactNode;
}) {
  return <main className="first-project" aria-labelledby="first-project-title">
    <header className="first-project-header">
      <div className="shell-brand"><span className="shell-mark" aria-hidden="true" />minuform</div>
      {accountControls}
    </header>
    <section className="catalog first-project-content">
      <h1 id="first-project-title">{title}</h1>
      {children}
    </section>
  </main>;
}

function FirstProjectForm({ clients, transport, accountControls, offline, finish }: {
  clients: Client[];
  offline?: boolean;
  transport: CatalogTransport;
  accountControls?: ReactNode;
  finish: (records: CatalogRecord[], projectId?: string) => void;
}) {
  const heading = useRef<HTMLParagraphElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const currencyInput = useRef<HTMLInputElement>(null);
  const rateInput = useRef<HTMLInputElement>(null);
  const saving = useRef(false);
  const retry = useRef<{ fingerprint: string; key: string; body: FirstProjectMutation } | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [client, setClient] = useState("");
  const [message, setMessage] = useState("");
  const [completedElsewhere, setCompletedElsewhere] = useState(false);
  const [invalid, setInvalid] = useState<"name" | "currency" | "rate">();
  useEffect(() => {
    if (currencyInput.current && !currencyInput.current.value) {
      currencyInput.current.value = deviceCurrency(navigator.language) ?? "";
    }
    nameInput.current?.focus();
  }, []);

  useEffect(() => {
    if (completedElsewhere) heading.current?.focus();
    else if (invalid === "name") nameInput.current?.focus();
    else if (invalid === "currency") currencyInput.current?.focus();
    else if (invalid === "rate") rateInput.current?.focus();
  }, [completedElsewhere, invalid]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (offline || saving.current || completedElsewhere) return;
    setInvalid(undefined);
    setMessage("");
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name")).trim();
    const clientName = String(data.get("clientName") ?? "").trim();
    const amount = String(data.get("rate")).trim();
    const currency = String(data.get("currency")).trim().toUpperCase();
    if (!name) {
      setInvalid("name");
      setMessage("Enter a project name.");
      return;
    }
    if (amount && currencyPlaces(currency) === undefined) {
      setInvalid("currency");
      setMessage("Enter a valid three-letter currency, such as PLN.");
      return;
    }
    const hourlyMinor = amount ? parseHourlyMinor(amount, currency, decimalSeparator(navigator.language)) : undefined;
    if (amount && hourlyMinor === undefined) {
      setInvalid("rate");
      setMessage("Enter a nonnegative hourly rate using the currency’s decimal precision.");
      return;
    }
    const clientId = client && client !== "new" ? client : null;
    const rate = hourlyMinor === undefined ? null : { hourlyMinor, currency };
    const fingerprint = JSON.stringify([name, clientId, clientName, rate]);
    if (retry.current?.fingerprint !== fingerprint) {
      retry.current = {
        fingerprint, key: crypto.randomUUID(),
        body: { firstProject: true, id: crypto.randomUUID(), name, clientId, rate,
          newClient: clientName ? { id: crypto.randomUUID(), name: clientName } : null },
      };
    }
    const { body, key } = retry.current;
    saving.current = true;
    setPending(true);
    try {
      const result = await transport({ method: "PUT", body, key });
      if ("error" in result) {
        setCompletedElsewhere(result.error.code === "onboarding_complete");
        setMessage(result.error.message);
      } else if ("record" in result && result.record.kind === "project") {
        finish(result.records, result.record.id);
      } else {
        setMessage("Couldn’t confirm the save. Try again.");
      }
    } catch (error) {
      setMessage(typeof error === "string" ? error : "Couldn’t save your project. Check your connection and try again.");
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  async function continueToToday() {
    if (offline || saving.current) return;
    saving.current = true;
    setPending(true);
    try {
      const result = await transport({ method: "GET" });
      if ("records" in result && result.records.some(record => record.kind === "project")) {
        finish(result.records);
      } else {
        setMessage("Couldn’t load your workspace. Check your connection and try again.");
      }
    } catch {
      setMessage("Couldn’t load your workspace. Check your connection and try again.");
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return <SetupFrame title="Create your first project" accountControls={accountControls}>
    <p className="first-project-connection" role="status">{offline ? "Connect and sign in to save your project. You can keep editing this draft." : ""}</p>
    <form onSubmit={submit} aria-busy={pending}>
      <fieldset disabled={pending || completedElsewhere}>
        <label>Project name
          <input ref={nameInput} name="name" required maxLength={120} aria-invalid={invalid === "name" || undefined}
            aria-describedby={invalid === "name" ? "first-project-feedback" : undefined} />
        </label>
        {clients.length > 0 && <label>Client (optional)
          <select value={client} onChange={event => setClient(event.target.value)}>
            <option value="">No client</option>
            {clients.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            <option value="new">New client</option>
          </select>
        </label>}
        {(clients.length === 0 || client === "new") && <label>{clients.length ? "New client name" : "Client name (optional)"}
          <input name="clientName" maxLength={120} required={client === "new"} />
        </label>}
        <div className="catalog-rate-fields">
          <label>Hourly rate (optional)
            <input ref={rateInput} name="rate" inputMode="decimal" aria-invalid={invalid === "rate" || undefined}
              aria-describedby={invalid === "rate" ? "first-project-feedback" : undefined} />
          </label>
          <label>Currency
            <input ref={currencyInput} name="currency"
              autoCapitalize="characters" maxLength={3} aria-invalid={invalid === "currency" || undefined}
              aria-describedby={invalid === "currency" ? "first-project-feedback" : undefined} />
          </label>
        </div>
      </fieldset>
      <p id="first-project-feedback" ref={heading} role="status" tabIndex={-1}>{message}</p>
      {completedElsewhere
        ? <button className="catalog-primary" type="button" disabled={offline} aria-disabled={pending || offline} onClick={() => void continueToToday()}>{pending ? "Loading…" : "Continue to Today"}</button>
        : <button className="catalog-primary" type="submit" disabled={pending || offline}>{pending ? "Saving…" : "Create project"}</button>}
    </form>
  </SetupFrame>;
}

export function FirstProjectToday({ project, clientName }: { project: Project; clientName?: string }) {
  return <section className="first-project-today" aria-label="Idle timer">
    <p className="first-project-elapsed">00:00:00</p>
    <p className="first-project-context">
      {clientName && <>{clientName} <span aria-hidden="true">/</span> </>}{project.name}
    </p>
    <p className="shell-empty">No entries today.</p>
  </section>;
}
