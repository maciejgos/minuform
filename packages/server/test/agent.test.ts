import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { eq, sql } from "drizzle-orm";
import { agentRequest, metadata } from "../src/agent.ts";
import { authService, randomSecret } from "../src/auth.ts";
import { catalogService } from "../src/catalog.ts";
import { connectDatabase } from "../src/database.ts";
import { agentUsage, users, workspaces } from "../src/schema.ts";
import { timerService } from "../src/timer.ts";

test("agent REST and stateless MCP share live scoped authorization and a read-only boundary", async t => {
  const origin = "https://synthetic.example";
  const issuer = "https://issuer.example";
  Object.assign(process.env, { MINUFORM_PUBLIC_ORIGIN: origin, AGENT_ISSUER: issuer,
    AGENT_INTROSPECTION_URL: issuer + "/introspect", AGENT_INTROSPECTION_BASIC: "synthetic", AGENT_CLIENT_ID: "test" });
  const { db, close } = connectDatabase(process.env.DATABASE_URL!);
  const auth = authService(db);
  const accounts: { userId: string; workspaceId: string }[] = [];
  t.after(async () => {
    try {
      for (const account of accounts) {
        await db.delete(workspaces).where(eq(workspaces.id, account.workspaceId));
        await db.delete(users).where(eq(users.id, account.userId));
      }
    } finally { await close(); }
  });
  async function create(subject: string) {
    const { secret } = await auth.complete("https://accounts.google.com", subject, null);
    const account = await auth.current(secret, "web");
    assert.ok(account);
    accounts.push(account);
    return { ...account, secret, subject };
  }
  const a = await create(randomUUID()), b = await create(randomUUID());
  const project = randomUUID();
  await catalogService(db).save(a.userId, a.workspaceId, randomUUID(), { kind: "project", id: project,
    name: "=1+1", archived: false, description: "private", billable: false, rate: null, clientId: null, expectedVersion: 0 });
  const bearer = "Bearer mfa_" + randomSecret();
  const claims = { active: true, aud: origin + "/mcp", iss: issuer, exp: Math.floor(Date.now()/1000) + 600,
    scope: "projects:read", sub: a.userId, google_sub: a.subject, token_type: "Bearer", token_use: "access", client_id: "test" };
  let override = {};
  const introspect = t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) =>
    Response.json(String(init.body).includes(bearer.slice(7)) ? { ...claims, ...override } : { active: false }));
  const call = (body: object, op?: string, authorization = bearer) => {
    const path = op ? "/api/v1/agent" : "/mcp";
    return agentRequest(new Request(origin + path, { method: "POST", body: JSON.stringify(body),
      headers: { authorization, cookie: "__Host-minuform-session=" + a.secret,
        "content-type": "application/json", accept: "application/json, text/event-stream" } }), () => db, path, op);
  };
  const op = "list_trackable_projects";
  const rpc = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: op, arguments: {} } };
  assert.deepEqual((await metadata("/mcp").json()).authorization_servers, [issuer]);
  for (const header of ["", "Bearer " + a.secret, "Bearer mfa_" + "a".repeat(39), "Bearer x.y.z"]) {
    assert.equal((await call(rpc, undefined, header)).status, 401);
  }
  assert.equal(introspect.mock.callCount(), 0);
  const init = await (await call({ ...rpc, method: "initialize", params: {
    protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" },
  } })).json();
  assert.equal(init.result.serverInfo.name, "minuform");
  const list = await (await call({ ...rpc, method: "tools/list", params: {} })).json();
  assert.deepEqual(list.result.tools.map((tool: { name: string }) => tool.name), [op]);
  const result = await (await call(rpc)).json();
  assert.deepEqual(result.result?.structuredContent, { projects: [{ id: project, name: "=1+1" }] });
  for (override of [{ active: false }, { exp: 1 }, { iss: origin }, { aud: origin }, { sub: b.userId },
    { google_sub: b.subject }, { client_id: "other" }, { token_use: "refresh" }]) {
    const rejected = await call(rpc);
    assert.equal(rejected.status, 401);
    assert.deepEqual(await rejected.json(), { error: 401 });
    assert.equal(rejected.headers.get("www-authenticate"),
      'Bearer resource_metadata="' + origin + '/.well-known/oauth-protected-resource/mcp"');
  }
  override = { scope: "entries:read" };
  assert.equal((await call(rpc)).status, 403);
  override = { sub: b.userId, google_sub: b.subject };
  assert.deepEqual((await (await call(rpc)).json()).result.structuredContent, { projects: [] });
  assert.equal((await call({}, op)).status, 401);
  override = { aud: origin + "/api/v1/agent", scope: "projects:read entries:propose reports:read csv:read entries:read timer:read clients:read" };
  assert.equal((await call({ workspaceId: b.workspaceId }, op)).status, 400);
  assert.equal((await call({}, "approve_entry")).status, 404);
  const startMs = Date.now();
  await new Promise(resolve => setTimeout(resolve, 10));
  const draft = { projectId: project, startMs, endMs: startMs + 1, description: "+1" };
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await (await call(draft, "propose_entry")).json(), { draft, saved: false, requiresHumanApproval: true });
  }
  const date = new Date(startMs).toISOString().slice(0, 10);
  const range = { from: date, through: date };
  assert.deepEqual(await (await call(range, "list_entries")).json(), { entries: [] });
  const saved = await timerService(db).execute(a.userId, a.workspaceId, randomUUID(),
    { action: "add_entry", ...draft, taskId: null, billable: false });
  assert.ok(!("error" in saved));
  assert.equal((await (await call(range, "summarize_report")).json()).trackedMs, 1);
  assert.match((await (await call(range, "export_csv")).json()).csv, /"'=1\+1".*"'\+1"/);
  assert.deepEqual(await (await call({}, "read_timer")).json(), { active: null });
  assert.deepEqual(await (await call({}, "list_clients")).json(), { clients: [] });
  const rest = override;
  override = { ...rest, sub: b.userId, google_sub: b.subject };
  assert.equal((await call(draft, "propose_entry")).status, 400);
  assert.equal((await (await call(range, "summarize_report")).json()).trackedMs, 0);
  override = rest;
  const owner = eq(agentUsage.userId, a.userId);
  await db.update(agentUsage).set({ minute: sql`now() + interval '1 hour'`, calls: 1 }).where(owner);
  assert.equal((await call({}, op)).status, 429);
  for (let attempt = 0; attempt < 2; attempt++) {
    const [before] = await db.update(agentUsage).set({ minute: sql`date_trunc('minute', now())`, calls: 59 })
      .where(owner).returning();
    const statuses = await Promise.all([call({}, op), call({}, op)]);
    const [after] = await db.select().from(agentUsage).where(owner);
    if (!attempt && after.minute > before.minute) continue;
    assert.deepEqual(statuses.map(r => r.status).sort(), [200, 429]);
    break;
  }
  await db.delete(workspaces).where(eq(workspaces.id, a.workspaceId));
  await db.delete(users).where(eq(users.id, a.userId));
  await create(a.subject);
  assert.equal((await call({}, op)).status, 401);
});
