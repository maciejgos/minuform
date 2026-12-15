import { Select } from "./select";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import type { AccountSettings, CatalogRecord, CatalogTransport, UpdateWorkspace, Workspace, WorkspaceMutationResult } from "@minuform/contracts";
import { decimalSeparator, hourlyRateDecimal, parseHourlyMinor, supportedCurrencies } from "@minuform/domain/catalog";
import { Projects } from "./projects";
import { useAppearance } from "./display-preferences";
import "./projects.css";
import "./settings.css";

// Intl omits the Etc/GMT fixed-offset zones even though it accepts them.
const fixedOffsetTimeZones = [
  "Etc/GMT",
  ...Array.from({ length: 12 }, (_, index) => `Etc/GMT+${index + 1}`),
  ...Array.from({ length: 14 }, (_, index) => `Etc/GMT-${index + 1}`),
];
const timeZones = [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone"), ...fixedOffsetTimeZones])];

export interface SettingsTransport {
  readWorkspace(): Promise<WorkspaceMutationResult>;
  saveWorkspace(body: UpdateWorkspace, key: string): Promise<WorkspaceMutationResult>;
  readAccount(): Promise<AccountSettings>;
  exportAccount(): Promise<string>;
  exportLocal?(): Promise<string>;
  revoke(sessionId: string): Promise<void>;
  remove(confirmation: string): Promise<void>;
}

function failure(error: unknown) {
  return typeof error === "string" ? error : error instanceof Error ? error.message : "The request failed. Try again.";
}

function requestKey(retry: { current?: { fingerprint: string; key: string } }, body: object) {
  const fingerprint = JSON.stringify(body);
  if (retry.current?.fingerprint !== fingerprint) retry.current = { fingerprint, key: crypto.randomUUID() };
  return retry.current.key;
}

function valueOptions(values: readonly string[], savedValue: string) {
  const choices = savedValue && !values.includes(savedValue) ? [savedValue, ...values] : values;
  return choices.map(value => <option key={value} value={value}>{value}</option>);
}

const sections = {
  general: "General",
  workspaces: "Workspaces",
  projects: "Projects",
  clients: "Clients",
  account: "Account",
} as const;
type Section = keyof typeof sections;

function subscribeToSection(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function getSection(): Section {
  const section = window.location.hash.slice(1).replace(/^\/settings\/?/, "");
  if (section === "settings-workspace") return "workspaces";
  return Object.hasOwn(sections, section) ? section as Section : "general";
}

interface SettingsProps {
  workspaceId: string;
  userId: string;
  transport: SettingsTransport;
  catalog: CatalogTransport;
  signOut: ReactNode;
  appVersion: string;
  nativeDisplay?: ReactNode;
}

export function Settings({ navigationMode = "path", ...props }: SettingsProps & { navigationMode?: "path" | "hash" }) {
  const section = useSyncExternalStore(subscribeToSection, getSection, () => "general" as const);
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(section);
  useEffect(() => {
    if (previous.current !== section) heading.current?.focus();
    previous.current = section;
  }, [section]);

  return <div className="settings-layout">
    <nav className="settings-nav" aria-label="Settings sections">
      {(Object.keys(sections) as Section[]).map(item => (
        <a key={item} href={navigationMode === "hash" ? `#/settings/${item}` : `#${item}`}
          aria-current={section === item ? "page" : undefined}>{sections[item]}</a>
      ))}
    </nav>
    <div className="settings-panel" role="region" aria-labelledby="settings-section-title">
      <h2 id="settings-section-title" ref={heading} tabIndex={-1}>{sections[section]}</h2>
      {section === "projects" || section === "clients"
        ? <Projects key={section} transport={props.catalog} workspaceId={props.workspaceId}
            fixedSection={section === "projects" ? "project" : "client"} />
        : <Preferences key={section} section={section} {...props} />}
    </div>
  </div>;
}

function Preferences({ section, workspaceId, userId, transport, catalog, signOut, appVersion, nativeDisplay }: SettingsProps & {
  section: "general" | "workspaces" | "account";
}) {
  const [appearance, setAppearance] = useAppearance();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [rate, setRate] = useState<Extract<CatalogRecord, { kind: "workspace_rate" }> | null>();
  const [account, setAccount] = useState<AccountSettings>();
  const [sessionsError, setSessionsError] = useState("");
  const [sessionsRevision, setSessionsRevision] = useState(0);
  const [revocation, setRevocation] = useState<{ status: "pending"; id: string }
    | { status: "success" } | { status: "failed"; message: string }>();
  const [workspaceError, setWorkspaceError] = useState("");
  const [rateError, setRateError] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [confirmation, setConfirmation] = useState("");
  const [deviceZoneSelection, setDeviceZoneSelection] = useState<{ version: number; value: string }>();
  const timeZoneSelect = useRef<HTMLButtonElement>(null);
  const sessionsHeading = useRef<HTMLHeadingElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const workspaceRetry = useRef<{ fingerprint: string; key: string }>(undefined);
  const rateRetry = useRef<{ fingerprint: string; key: string }>(undefined);
  const inFlight = useRef(false);
  const currentSession = account?.sessions.find(session => session.id === account.sessionId);
  const revoking = revocation?.status === "pending";

  useEffect(() => {
    if (section !== "workspaces") return;
    let current = true;
    void transport.readWorkspace().then(result => {
      if ("error" in result) throw new Error(result.error.message);
      if (current) { setWorkspace(result.workspace); setWorkspaceError(""); }
    }).catch(error => { if (current) setWorkspaceError(failure(error)); });
    void catalog({ method: "GET" }).then(result => {
      if ("error" in result) throw new Error(result.error.message);
      if ("offline" in result && result.offline) throw new Error("Connect to manage workspace billing defaults.");
      if (current) {
        setRate(result.records.find(record => record.kind === "workspace_rate") ?? null);
        setRateError("");
      }
    }).catch(error => { if (current) setRateError(failure(error)); });
    return () => { current = false; };
  }, [section, transport, catalog, revision]);

  useEffect(() => {
    if (section !== "account") return;
    let current = true;
    void transport.readAccount().then(result => {
      if (current) setAccount(result);
    }).catch(error => {
      if (current) setSessionsError(failure(error));
    });
    return () => { current = false; };
  }, [section, transport, sessionsRevision]);

  async function revokeSession(id: string, button: HTMLButtonElement) {
    if (revocation?.status === "pending") return;
    setRevocation({ status: "pending", id });
    try {
      await transport.revoke(id);
      if (document.activeElement === button) sessionsHeading.current?.focus();
      setAccount(previous => previous && { ...previous, sessions: previous.sessions.filter(session => session.id !== id) });
      setRevocation({ status: "success" });
    } catch (error) {
      setRevocation({ status: "failed", message: failure(error) });
    }
  }

  async function act(run: () => Promise<string>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try { setMessage(await run()); }
    catch (error) { setError(failure(error)); }
    finally { setBusy(false); inFlight.current = false; }
  }

  function saveWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspace) return;
    const form = new FormData(event.currentTarget);
    const body = {
      expectedVersion: workspace.version,
      timeZone: String(form.get("timeZone")).trim(),
      preferredCurrency: String(form.get("currency")).trim().toUpperCase() || null,
    };
    void act(async () => {
      const result = await transport.saveWorkspace(body, requestKey(workspaceRetry, body));
      if ("error" in result) {
        if (result.error.code === "stale_version") setWorkspace(result.error.current);
        throw new Error(result.error.code === "stale_version"
          ? "Workspace defaults changed elsewhere. Review the current values before saving." : result.error.message);
      }
      workspaceRetry.current = undefined;
      setWorkspace(result.workspace);
      return "Workspace defaults saved.";
    });
  }

  function saveRate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (rate === undefined) return;
    const form = new FormData(event.currentTarget);
    const amount = String(form.get("amount")).trim();
    const currency = String(form.get("currency")).trim().toUpperCase();
    void act(async () => {
      const hourlyMinor = amount ? parseHourlyMinor(amount, currency, decimalSeparator()) : undefined;
      if (amount && hourlyMinor === undefined) {
        throw new Error("Choose a supported currency and enter a nonnegative rate with the correct decimal precision.");
      }
      const body = { kind: "workspace_rate" as const, id: workspaceId, expectedVersion: rate?.version ?? 0,
        rate: hourlyMinor === undefined ? null : { hourlyMinor, currency } };
      const result = await catalog({ method: "PUT", body, key: requestKey(rateRetry, body) });
      if ("error" in result) {
        if (result.error.code === "stale_version") setRevision(value => value + 1);
        throw new Error(result.error.message);
      }
      rateRetry.current = undefined;
      setRate(result.records.find(record => record.kind === "workspace_rate") ?? null);
      return "Hourly rate saved.";
    });
  }

  const deviceTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const exportLocal = transport.exportLocal;
  const preferredCurrency = workspace?.preferredCurrency ?? "";
  const rateCurrency = rate?.rate?.currency ?? preferredCurrency;
  return <div className="settings">
    {section === "workspaces" && <section aria-labelledby="settings-workspace">
      <h3 id="settings-workspace">Personal workspace</h3>
      {workspaceError && <p role="alert" className="settings-feedback">{workspaceError}</p>}
      {workspace && !workspaceError && <form key={workspace.version} onSubmit={saveWorkspace}>
        <fieldset disabled={busy}>
          <div className="settings-fields">
            <label>Time zone <Select aria-label="Time zone" ref={timeZoneSelect} name="timeZone"
              value={deviceZoneSelection?.version === workspace.version ? deviceZoneSelection.value : workspace.timeZone}
              onValueChange={value => setDeviceZoneSelection({ version: workspace.version, value })} required>
              {valueOptions([...new Set([...timeZones, deviceTimeZone])], workspace.timeZone)}
            </Select></label>
            <label>Preferred currency <Select aria-label="Preferred currency" name="currency" defaultValue={preferredCurrency}>
              <option value="">No preference</option>
              {valueOptions(supportedCurrencies, preferredCurrency)}
            </Select></label>
          </div>
          <div className="settings-actions">
            {deviceTimeZone !== workspace.timeZone && <button type="button" onClick={() => {
              setDeviceZoneSelection({ version: workspace.version, value: deviceTimeZone });
              timeZoneSelect.current?.focus();
            }}>Select device time zone ({deviceTimeZone})</button>}
            <button type="submit">Save workspace defaults</button>
          </div>
        </fieldset>
      </form>}
      {rateError && <p role="alert" className="settings-feedback">{rateError}</p>}
      {rate !== undefined && !rateError && <form key={`${rate?.version ?? 0}:${preferredCurrency}`} onSubmit={saveRate}>
        <fieldset disabled={busy}>
          <div className="settings-fields">
            <label>Default hourly rate <input name="amount" inputMode="decimal" maxLength={24}
              defaultValue={rate?.rate ? hourlyRateDecimal(rate.rate).replace(".", decimalSeparator()) : ""} /></label>
            <label>Rate currency <Select aria-label="Rate currency" name="currency" defaultValue={rateCurrency}>
              <option value="">Select currency</option>
              {valueOptions(supportedCurrencies, rateCurrency)}
            </Select></label>
          </div>
          <p>Used for future entries on projects without their own rate. Clear the amount to remove the default.</p>
          <button type="submit">Save hourly rate</button>
        </fieldset>
      </form>}
      {((!workspace && !workspaceError) || (rate === undefined && !rateError)) && <p role="status">Loading workspace defaults…</p>}
      {(workspaceError || rateError) && <button type="button" disabled={busy} onClick={() => setRevision(value => value + 1)}>
        Reload workspace defaults
      </button>}
    </section>}
    {section === "general" && <>
      <section aria-labelledby="settings-display">
        <h3 id="settings-display">Display</h3>
        <label>Appearance <Select aria-label="Appearance" value={appearance} onValueChange={value => {
          if (value === "system" || value === "light" || value === "dark") {
            try { setAppearance(value); setError(""); }
            catch { setError("Couldn’t save appearance on this device."); }
          }
        }}>
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </Select></label>
        {nativeDisplay}
      </section>
      <section aria-labelledby="settings-about">
        <h3 id="settings-about">About</h3>
        <p className="settings-id">Minuform version <span>{appVersion}</span></p>
      </section>
    </>}
    {section === "account" && <>
      <section aria-labelledby="settings-profile">
        <h3 id="settings-profile">Profile</h3>
        <p className="settings-id">Account ID <span>{userId}</span></p>
      </section>
      <section aria-labelledby="settings-sessions">
        <h3 id="settings-sessions" ref={sessionsHeading} tabIndex={-1}>Sessions</h3>
        <ul>
          <li>
            <div>
              <strong>{currentSession && (currentSession.kind === "desktop" ? "Mac · " : "Web · ")}This session</strong>
              {currentSession && <p>{sessionDetails(currentSession)}</p>}
            </div>
            <div>{signOut}</div>
          </li>
          {account?.sessions.filter(session => session.id !== account.sessionId).map(session => <li key={session.id}>
            <div><strong>{session.kind === "desktop" ? "Mac" : "Web"}</strong>
              <p>{sessionDetails(session)}</p></div>
            <button type="button" aria-disabled={revoking}
              aria-label={`Revoke ${session.kind === "desktop" ? "Mac" : "Web"} session ${session.id.slice(0, 8)}`}
              onClick={event => void revokeSession(session.id, event.currentTarget)}>
              {revoking && revocation.id === session.id ? "Revoking…" : "Revoke"}
            </button>
          </li>)}
        </ul>
        <p className="settings-session-status" role="status">
          {!account && !sessionsError && "Loading sessions…"}
          {revoking && "Revoking session…"}
          {revocation?.status === "success" && "Session revoked."}
        </p>
        {sessionsError && <div className="settings-actions">
          <p role="alert" className="settings-feedback">{sessionsError}</p>
          <button type="button" onClick={() => {
            sessionsHeading.current?.focus();
            setSessionsError("");
            setSessionsRevision(value => value + 1);
          }}>Reload sessions</button>
        </div>}
        {revocation?.status === "failed" && <p role="alert" className="settings-feedback">{revocation.message}</p>}
      </section>
      <section aria-labelledby="settings-data">
        <h3 id="settings-data">Account data</h3>
        <p>Download your synced workspace, catalog and time entries as JSON.</p>
        <div className="settings-actions">
          <button type="button" onClick={() => void act(transport.exportAccount)} disabled={busy || !account}>Export account data</button>
          {exportLocal && <button type="button" onClick={() => void act(exportLocal)} disabled={busy}>Export this Mac’s journal</button>}
          <button type="button" ref={deleteButton} onClick={() => {
            setConfirmation("");
            deleteDialog.current?.showModal();
          }} disabled={busy || !account}>Delete account</button>
        </div>
      </section>
      <dialog ref={deleteDialog} aria-labelledby="settings-delete-title" onClose={() => deleteButton.current?.focus()}
        onCancel={event => { if (busy) event.preventDefault(); }}>
        <h2 id="settings-delete-title">Delete your Minuform account?</h2>
        <p>This permanently removes your synced data and revokes every Minuform session. Sync or export your work on every Mac first.</p>
        <p>Local journals stay on their Macs. Backups expire according to the hosting provider’s retention policy.</p>
        <form onSubmit={event => {
          event.preventDefault();
          if (confirmation === "DELETE") void act(async () => {
            try { await transport.remove(confirmation); }
            catch (error) { deleteDialog.current?.close(); throw error; }
            return "Account deleted.";
          });
        }}>
          <label>Type DELETE to confirm <input value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={busy} /></label>
          <div className="settings-actions">
            <button type="button" autoFocus disabled={busy} onClick={() => deleteDialog.current?.close()}>Cancel</button>
            <button type="submit" className="settings-danger" disabled={busy || confirmation !== "DELETE"}>Delete account</button>
          </div>
        </form>
      </dialog>
    </>}
    <p className="settings-save-status" role="status">{message}</p>
    {error && <p role="alert" className="settings-feedback">{error}</p>}
  </div>;
}

function sessionDetails({ expiresAt, id }: AccountSettings["sessions"][number]) {
  return `Expires ${new Date(expiresAt).toLocaleDateString()} · ${id.slice(0, 8)}`;
}
