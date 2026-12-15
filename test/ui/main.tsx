import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { Select } from "../../packages/ui/src/select";
import { CatalogEditor } from "../../packages/ui/src/catalog-editor";
import { AppShell } from "../../packages/ui/src/app-shell";
import { DisplayAppearance } from "../../packages/ui/src/display-preferences";
import { Settings, type SettingsTransport } from "../../packages/ui/src/settings";
import { Today } from "../../packages/ui/src/today";
import "../../packages/ui/src/today.css";
import { History } from "../../packages/ui/src/history";
import { Reports } from "../../packages/ui/src/reports";
import type { CatalogSnapshot, TimerTransport } from "@minuform/contracts";
import "../../packages/ui/src/app-shell.css";
import "../../packages/ui/src/history.css";
import "../../packages/ui/src/reports.css";
import "../../packages/ui/src/projects.css";

const start = new Date();
start.setUTCHours(8, 0, 0, 0);
const catalog: CatalogSnapshot = { timeZone: "UTC", records: [
  { id: "client", version: 1, effectiveAt: "2026-01-01T00:00:00Z", kind: "client", name: "Northstar", archived: false },
  ...["Architecture", "Growth"].map((name, i) => ({ id: `project-${i}`, version: 1, effectiveAt: "2026-01-01T00:00:00Z", kind: "project" as const, name, clientId: "client", description: "", archived: false, billable: true, rate: null })),
] };
const transport: TimerTransport = {
  read: async () => ({ active: null, elapsedMs: 0, recovery: null, recentProjectIds: [], entries: [{
    id: "entry", sessionId: "session", version: 1,
    category: { projectId: "project-0", clientId: "client", taskId: null, description: "Architecture review", billable: true, rate: { hourlyMinor: 18000, currency: "USD" } },
    segments: [{ startMs: start.getTime(), endMs: start.getTime() + 3600000 }], durationMs: 3600000,
  }] }),
  execute: async () => ({ active: null, elapsedMs: 0, recovery: null }),
};
const workspace = { id: "test", version: 1, timeZone: "Pacific/Auckland", preferredCurrency: "USD" };
const settings: SettingsTransport = {
  readWorkspace: async () => ({ workspace }),
  saveWorkspace: async body => ({ workspace: { ...workspace, ...body, version: 2 } }),
  readAccount: async () => { throw new Error("Not used"); },
  exportAccount: async () => "", revoke: async () => {}, remove: async () => {},
};
function App() {
  const [dialog, setDialog] = useState(false);
  const [result, setResult] = useState("");
  const [value, setValue] = useState("");
  const route = location.hash;
  if (route.includes("settings")) return <main className="shell-main"><Settings navigationMode="hash" workspaceId="test" userId="test" transport={settings} catalog={async () => catalog} signOut={null} appVersion="test" /></main>;
  if (route === "#today") return <AppShell destination="today"><Today workspaceId="test" catalog={catalog} transport={transport} /></AppShell>;
  if (route === "#history") return <AppShell destination="history"><History catalog={catalog} workspaceId="test" transport={transport} /></AppShell>;
  if (route === "#reports") return <Reports catalog={catalog} transport={transport} />;
  return <main className="shell-main catalog"><h1>Dropdown regression fixture</h1>
    <form onSubmit={event => { event.preventDefault(); setResult(JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)))); }}>
      <label>Project <Select aria-label="Project" name="project" required defaultValue="">
        <option value="">Choose a project</option><option value="architecture">Architecture</option><option value="growth">Growth</option><option value="archived" disabled>Archived project</option>
      </Select></label>
      <button>Save</button><button type="reset">Reset</button>
    </form>
    <Select aria-label="Controlled project" value={value} onValueChange={value => setValue(value)}><option value="">All projects</option><option value="architecture">Architecture</option></Select>
    <output aria-label="Controlled value">{value}</output>
    <fieldset disabled><Select aria-label="Busy project"><option value="a">Architecture</option></Select></fieldset>
    <button onClick={() => setDialog(true)}>Edit project</button>
    <output aria-label="Saved values">{result}</output>
    {dialog && <CatalogEditor fields={{ kind: "project", name: "Architecture", description: "", archived: false, billable: true, rate: null, clientId: null }} clients={catalog.records} busy={false} saveDisabled={false} error={undefined} close={() => setDialog(false)} save={fields => { setResult(JSON.stringify(fields)); setDialog(false); }} />}
  </main>;
}
createRoot(document.getElementById("root")!).render(<><DisplayAppearance /><App /></>);
