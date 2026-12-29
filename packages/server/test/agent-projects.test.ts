import assert from "node:assert/strict";
import test from "node:test";
import { trackableProjects } from "../src/agent-projects.ts";

test("trackable project allowlist and archived parents", () => {
  const base = { version: 1, effectiveAt: new Date().toISOString(), archived: false };
  const client = { ...base, kind: "client" as const, id: "c", name: "Client" };
  const project = { ...base, kind: "project" as const, id: "p", name: "Work", description: "private",
    clientId: client.id, billable: true, rate: { hourlyMinor: 100, currency: "USD" } };
  assert.deepEqual(trackableProjects([client, project]), { projects: [{ id: "p", name: "Work", clientName: "Client" }] });
  for (const records of [[], [project], [{ ...client, archived: true }, project], [client, { ...project, archived: true }]]) {
    assert.deepEqual(trackableProjects(records), { projects: [] });
  }
});
