import { reviewAction } from "../src/agent-actions.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { eq, sql } from "drizzle-orm";
import { agentRequest, metadata } from "../src/agent.ts";
import { authService, randomSecret } from "../src/auth.ts";
import { catalogService } from "../src/catalog.ts";
import { connectDatabase } from "../src/database.ts";
import { agentActions, agentGrants, agentRefreshTokens, agentUsage, sessions, timerEntries, users, workspaces } from "../src/schema.ts";
import { issuerRequest, discovery } from "../src/agent-issuer.ts";
import { chatGPT } from "../src/chatgpt-client.ts";
import { digest } from "../src/agent-auth.ts";

test("hosted production defaults off before database access", async () => {
  const origin = "https://minuform.vercel.app";
  Object.assign(process.env, { NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production", MINUFORM_PUBLIC_ORIGIN: origin,
    AGENT_CLIENT_ID: chatGPT.client, AGENT_REDIRECT_URI: chatGPT.redirect, AGENT_CHATGPT_PROJECTS: "off" });
  let attempts = 0;
  const unavailable = () => { attempts++; throw new Error("unexpected database access"); };
  assert.equal(discovery(new Request(origin)).status, 503);
  for (const path of ["/mcp", "/api/v1/agent"] as const) {
    assert.equal(metadata(path, new Request(origin)).status, 503);
    const request = new Request(origin + path, { method: "POST" });
    assert.equal((await agentRequest(request, unavailable, path, "list_trackable_projects")).status, 503);
  }
  for (const endpoint of ["authorize", "token", "revoke"]) {
    assert.equal((await issuerRequest(new Request(origin + "/oauth/" + endpoint), unavailable, endpoint)).status, 503);
  }
  process.env.AGENT_CHATGPT_PROJECTS = "enabled";
  assert.equal(discovery(new Request(origin)).status, 503);
  process.env.AGENT_CHATGPT_USER_ID = randomUUID();
  assert.equal(discovery(new Request(origin)).status, 200);
  assert.equal(discovery(new Request("https://preview.example")).status, 503);
  for (const key of ["AGENT_CLIENT_ID", "AGENT_REDIRECT_URI", "MINUFORM_PUBLIC_ORIGIN"] as const) {
    const previous = process.env[key];
    process.env[key] = "unexpected";
    assert.equal(discovery(new Request(origin)).status, 503);
    process.env[key] = previous;
  }
  assert.equal(metadata("/api/v1/agent", new Request(origin)).status, 503);
  process.env.VERCEL_ENV = "preview";
  assert.equal(discovery(new Request(origin)).status, 503);
  assert.equal(attempts, 0);
  delete process.env.VERCEL_ENV;
  delete process.env.VERCEL;
});

test("agent REST and stateless MCP share live scoped authorization and a read-only boundary", async t => {
  const origin = "https://synthetic.example";
  const redirect = "https://client.example/callback";
  const forwarded = { "x-vercel-forwarded-for": randomUUID() };
  Object.assign(process.env, { NODE_ENV: "test", MINUFORM_PUBLIC_ORIGIN: origin, AGENT_CLIENT_ID: "test", AGENT_REDIRECT_URI: redirect });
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
  const post = (endpoint: string, fields: Record<string, string>, secret?: string, from = origin) =>
    issuerRequest(new Request(origin + "/oauth/" + endpoint, { method: "POST", headers: { ...forwarded, origin: from },
      body: new URLSearchParams(fields) }), () => db, endpoint, secret);
  const full = "projects:read entries:propose reports:read csv:read entries:read timer:read clients:read";
  async function codeFor(account: typeof a, path = "/mcp", scope = "projects:read") {
    const code_verifier = randomSecret(), state = randomSecret();
    const client = { client_id: "test", redirect_uri: redirect, resource: origin + path };
    const query = new URLSearchParams({ ...client, response_type: "code", state, scope,
      code_challenge: digest(code_verifier), code_challenge_method: "S256" });
    const page = () => new Request(origin + "/oauth/authorize?" + query, { headers: forwarded });
    const consentPage = await issuerRequest(page(), () => db, "authorize", account.secret);
    assert.equal(consentPage.status, 200);
    const consent = (await consentPage.text()).match(/name="consent" value="([^"]+)"/)?.[1];
    assert.ok(consent);
    const fields = { consent, decision: "allow" };
    assert.equal((await post("authorize", fields, account.secret, "https://other.example")).status, 403);
    assert.equal((await post("authorize", fields, account === a ? b.secret : a.secret)).status, 400);
    const response = await post("authorize", fields, account.secret);
    assert.equal(response.status, 303);
    assert.equal((await post("authorize", fields, account.secret)).status, 400);
    const location = new URL(response.headers.get("location")!);
    assert.equal(location.searchParams.get("iss"), origin);
    assert.ok(location.searchParams.get("state") === state);
    const code = location.searchParams.get("code");
    assert.ok(code);
    return { ...client, code, code_verifier, grant_type: "authorization_code" };
  }
  async function issue(account: typeof a, path?: string, scope?: string) {
    const response = await post("token", await codeFor(account, path, scope));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.access_token && !body.refresh_token);
    return "Bearer " + body.access_token;
  }
  assert.deepEqual((await discovery(new Request(origin)).json()).code_challenge_methods_supported, ["S256"]);
  const params = { client_id: "test", redirect_uri: redirect, resource: origin + "/mcp", response_type: "code",
    state: randomSecret(), scope: "projects:read", code_challenge: digest(randomSecret()), code_challenge_method: "S256" };
  const begin = (args: Record<string, string>) => new Request(origin + "/oauth/authorize?" + new URLSearchParams(args), { headers: forwarded });
  assert.equal((await issuerRequest(begin(params), () => db, "authorize")).status, 401);
  for (const change of [{ code_challenge_method: "plain" }, { code_challenge: "" }, { client_id: "other" },
    { redirect_uri: redirect + "/other" }, { resource: "https://other.example/mcp" }, { scope: "entries:write" }]) {
    assert.equal((await issuerRequest(begin({ ...params, ...change }), () => db, "authorize", a.secret)).status, 400);
  }
  const denied = await issuerRequest(begin(params), () => db, "authorize", a.secret);
  const handle = (await denied.text()).match(/name="consent" value="([^"]+)"/)?.[1];
  assert.ok(handle);
  const refusal = await post("authorize", { consent: handle, decision: "deny" }, a.secret);
  const refused = new URL(refusal.headers.get("location")!).searchParams;
  assert.equal(refused.get("iss"), origin);
  assert.ok(!refused.has("code") && refused.get("error") === "access_denied");
  assert.equal((await post("authorize", { consent: handle, decision: "allow" }, a.secret)).status, 400);
  const stale = await codeFor(a);
  const invalidExchanges: Record<string, string>[] = [{ code_verifier: "" }, { resource: origin + "/api/v1/agent" }, { scope: "csv:read" },
    { client_id: "other" }, { redirect_uri: redirect + "/other" }];
  for (const change of invalidExchanges) {
    assert.equal((await post("token", { ...stale, ...change })).status, 400);
  }
  await db.update(agentGrants).set({ expiresAt: new Date(0) }).where(eq(agentGrants.codeHash, digest(stale.code)));
  assert.equal((await post("token", stale)).status, 400);
  const invalid = await codeFor(a);
  assert.equal((await post("token", { ...invalid, code_verifier: randomSecret() })).status, 400);
  assert.equal((await post("token", invalid)).status, 400);
  const race = await codeFor(a);
  const exchanges = await Promise.all([post("token", race), post("token", race)]);
  assert.deepEqual(exchanges.map(r => r.status).sort(), [200, 400]);
  let bearer = await issue(a);
  const call = (body: object, op?: string, authorization = bearer) => {
    const path = op ? "/api/v1/agent" : "/mcp";
    return agentRequest(new Request(origin + path, { method: "POST", body: JSON.stringify(body),
      headers: { ...forwarded, authorization, cookie: "__Host-minuform-session=" + a.secret,
        "content-type": "application/json", accept: "application/json, text/event-stream" } }), () => db, path, op);
  };
  const op = "list_trackable_projects";
  const rpc = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: op, arguments: {} } };
  assert.deepEqual((await metadata("/mcp", new Request(origin)).json()).authorization_servers, [origin]);
  for (const header of ["", "Bearer " + a.secret, "Bearer mfa_" + "a".repeat(39), "Bearer x.y.z"]) {
    assert.equal((await call(rpc, undefined, header)).status, 401);
  }

  const init = await (await call({ ...rpc, method: "initialize", params: {
    protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" },
  } })).json();
  assert.equal(init.result.serverInfo.name, "minuform");
  const list = await (await call({ ...rpc, method: "tools/list", params: {} })).json();
  assert.deepEqual(list.result.tools.map((tool: { name: string }) => tool.name), [op]);
  const result = await (await call(rpc)).json();
  assert.deepEqual(result.result?.structuredContent, { projects: [{ id: project, name: "=1+1" }] });
  const replayed = (await exchanges.find(r => r.ok)!.json()).access_token;
  assert.equal((await call(rpc, undefined, "Bearer " + replayed)).status, 401);
  const expired = await issue(a);
  await db.update(agentGrants).set({ expiresAt: new Date(0) }).where(eq(agentGrants.tokenHash, digest(expired.slice(7))));
  assert.equal((await call(rpc, undefined, expired)).status, 401);
  const other = await issue(b);
  assert.equal((await post("revoke", { client_id: "test", token: bearer.slice(7) })).status, 200);
  const rejected = await call(rpc);
  assert.equal(rejected.status, 401);
  assert.deepEqual(await rejected.json(), { error: 401 });
  assert.equal(rejected.headers.get("www-authenticate"),
    'Bearer resource_metadata="' + origin + '/.well-known/oauth-protected-resource/mcp", scope="projects:read", error="invalid_token"');
  bearer = await issue(a, "/mcp", "entries:read");
  assert.equal((await call(rpc)).status, 403);
  bearer = other;
  assert.deepEqual((await (await call(rpc)).json()).result.structuredContent, { projects: [] });
  assert.equal((await call({}, op)).status, 401);
  bearer = await issue(a, "/api/v1/agent", full);
  assert.equal((await call({ workspaceId: b.workspaceId }, op)).status, 400);
  assert.equal((await call({}, "approve_entry")).status, 404);
  const startMs = Date.now();
  await new Promise(resolve => setTimeout(resolve, 10));
  const draft = { projectId: project, startMs, endMs: startMs + 1, description: "+1" };
  const date = new Date(startMs).toISOString().slice(0, 10);
  const range = { from: date, through: date };
  const snapshot = () => Promise.all(["list_entries", "summarize_report", "export_csv"].map(async operation =>
    (await call(range, operation)).json()));
  const before = await snapshot();
  assert.deepEqual(before[0], { entries: [] });
  assert.equal(before[1].trackedMs, 0);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await (await call(draft, "propose_entry")).json(), { draft, saved: false, requiresHumanApproval: true });
  }
  assert.deepEqual(await snapshot(), before);
  const web = process.env.TIMER_TEST_ORIGIN;
  assert.ok(web && /^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/.test(web));
  const url = web + "/api/v1/workspaces/" + a.workspaceId + "/entries";
  const key = randomUUID();
  const save = (credential: Record<string, string>) => fetch(url, { method: "POST", redirect: "error",
    headers: { "content-type": "application/json", origin: web, "idempotency-key": key, ...credential },
    body: JSON.stringify({ ...draft, taskId: null, billable: false }) });
  assert.equal((await save({ authorization: bearer })).status, 401);
  const cookie = "__Host-minuform-session=" + a.secret;
  const saved = await save({ cookie });
  assert.equal(saved.status, 200);
  assert.deepEqual(await (await save({ cookie })).json(), await saved.json());
  const after = await snapshot();
  assert.equal(after[0].entries.length, 1);
  assert.equal(after[2].csv.split("\r\n").length, 3);
  assert.equal((await (await call(range, "summarize_report")).json()).trackedMs, 1);
  assert.match((await (await call(range, "export_csv")).json()).csv, /"'=1\+1".*"'\+1"/);
  assert.deepEqual(await (await call({}, "read_timer")).json(), { active: null });
  assert.deepEqual(await (await call({}, "list_clients")).json(), { clients: [] });
  const rest = bearer;
  bearer = await issue(b, "/api/v1/agent", full);
  assert.equal((await call(draft, "propose_entry")).status, 400);
  assert.equal((await (await call(range, "summarize_report")).json()).trackedMs, 0);
  await auth.revokeWeb(b.secret);
  assert.equal((await call({}, op)).status, 401);
  bearer = rest;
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

test("synthetic ChatGPT pilot pins OAuth, rotates grants and requires web approval for optional writes", async t => {
  const origin = "https://synthetic.example";
  Object.assign(process.env, { NODE_ENV: "test", MINUFORM_PUBLIC_ORIGIN: origin,
    AGENT_CLIENT_ID: chatGPT.client, AGENT_REDIRECT_URI: chatGPT.redirect });
  const server = await discovery(new Request(origin)).json();
  assert.equal(server.issuer, origin);
  assert.equal(server.authorization_response_iss_parameter_supported, true);
  assert.equal(server.client_id_metadata_document_supported, true);
  assert.deepEqual(server.scopes_supported, ["projects:read"]);
  assert.deepEqual(server.grant_types_supported, ["authorization_code", "refresh_token"]);
  assert.deepEqual((await metadata("/mcp", new Request(origin)).json()).authorization_servers, [origin]);
  assert.equal(metadata("/api/v1/agent", new Request(origin)).status, 503);

  const { db, close } = connectDatabase(process.env.DATABASE_URL!);
  const auth = authService(db);
  const { secret } = await auth.complete("https://accounts.google.com", randomUUID(), null);
  const account = await auth.current(secret, "web");
  assert.ok(account);
  t.after(async () => {
    try {
      await db.delete(workspaces).where(eq(workspaces.id, account.workspaceId));
      await db.delete(users).where(eq(users.id, account.userId));
    } finally { await close(); }
  });
  let attempts = 0;
  const rest = await agentRequest(new Request(origin + "/api/v1/agent/list_trackable_projects"), () => {
    attempts++;
    return db;
  }, "/api/v1/agent", "list_trackable_projects");
  assert.equal(rest.status, 503);
  assert.equal(attempts, 0);
  const headers = { origin, "x-vercel-forwarded-for": randomUUID() };
  const verifier = randomSecret();
  const registration = { client_id: chatGPT.client, redirect_uri: chatGPT.redirect, resource: origin + "/mcp" };
  const params = { ...registration, state: randomSecret(), scope: "projects:read", response_type: "code",
    code_challenge: digest(verifier), code_challenge_method: "S256" };
  const begin = (change = {}) => issuerRequest(new Request(origin + "/oauth/authorize?" +
    new URLSearchParams({ ...params, ...change }), { headers }), () => db, "authorize", secret);
  const post = (endpoint: string, body: Record<string, string>) => issuerRequest(new Request(origin + "/oauth/" + endpoint,
    { headers, method: "POST", body: new URLSearchParams(body) }), () => db, endpoint, secret);
  const document = { client_id: chatGPT.client, redirect_uris: [chatGPT.redirect], token_endpoint_auth_methods_supported: ["none"],
    grant_types: ["authorization_code"], response_types: ["code"] };
  let published = {};
  const lookup = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, chatGPT.client);
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    return Response.json(published);
  });
  for (const change of [{ client_id: "https://other.example/client.json" }, { redirect_uri: chatGPT.redirect + "/other" },
    { resource: origin + "/api/v1/agent" }, { scope: "projects:read csv:read" }]) {
    assert.equal((await begin(change)).status, 400);
  }
  assert.equal(lookup.mock.callCount(), 0);
  for (const change of [{ client_id: "other" }, { redirect_uris: [] }, { token_endpoint_auth_methods_supported: ["private_key_jwt"] }]) {
    published = { ...document, ...change };
    assert.equal((await begin()).status, 503);
  }
  published = document;
  for (const decision of ["deny", "allow"]) {
    const page = await begin();
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /<h1>Allow ChatGPT to access Minuform\?<\/h1>/);
    assert.match(html, /Verified client origin\s*<span class="origin">https:\/\/chatgpt\.com<\/span>/);
    assert.ok(!html.includes(chatGPT.client));
    assert.match(html, /See projects available for tracking/);
    assert.doesNotMatch(html, /Request to create a client/);
    const consent = html.match(/name="consent" value="([^"]+)"/)?.[1];
    assert.ok(consent);
    const redirect = await post("authorize", { decision, consent });
    assert.equal(redirect.status, 303);
    const destination = new URL(redirect.headers.get("location")!);
    assert.equal(destination.origin + destination.pathname, chatGPT.redirect);
    assert.equal(destination.searchParams.get("iss"), origin);
    assert.ok(destination.searchParams.get("state") === params.state);
    if (decision === "deny") {
      assert.equal(destination.searchParams.get("error"), "access_denied");
      assert.ok(!destination.searchParams.has("code"));
      continue;
    }
    const code = destination.searchParams.get("code");
    assert.ok(code);
    const exchange = await post("token", { ...registration, code, grant_type: "authorization_code", code_verifier: verifier });
    assert.equal(exchange.status, 200);
    const { access_token: token, refresh_token } = await exchange.json();
    assert.match(refresh_token, /^rt_[a-f0-9]{64}$/);
    const call = (name?: string, bearer = token) => agentRequest(new Request(origin + "/mcp", { method: "POST",
      headers: { ...headers, authorization: "Bearer " + bearer, "content-type": "application/json",
        accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: name ? "tools/call" : "tools/list",
        params: name ? { name, arguments: {} } : {} }) }), () => db, "/mcp");
    const tools = (await (await call()).json()).result.tools;
    assert.deepEqual(tools.map((tool: {name: string}) => tool.name), ["list_trackable_projects"]);
    assert.deepEqual((await (await call("list_trackable_projects")).json()).result.structuredContent, { projects: [] });
    assert.equal((await call("export_csv")).status, 404);
    const row = eq(agentGrants.tokenHash, digest(token));
    await db.update(agentGrants).set({ scope: ["projects:read", "csv:read"] }).where(row);
    assert.equal((await call("list_trackable_projects")).status, 401);
    await db.update(agentGrants).set({ scope: ["projects:read"] }).where(row);
    assert.equal((await call("list_trackable_projects")).status, 200);
    const refresh = (value: string, patch = {}) => post("token", { client_id: chatGPT.client,
      grant_type: "refresh_token", refresh_token: value, ...patch });
    assert.equal((await refresh(refresh_token, { client_id: "wrong" })).status, 400);
    assert.equal((await refresh(refresh_token, { resource: origin + "/api/v1/agent" })).status, 400);
    assert.equal((await refresh(refresh_token, { redirect_uri: chatGPT.redirect + "/wrong" })).status, 400);
    assert.equal((await (await refresh(refresh_token, { scope: "projects:read csv:read" })).json()).error, "invalid_scope");
    assert.equal((await refresh(token)).status, 400);

    const [initial] = await db.select().from(agentRefreshTokens).where(eq(agentRefreshTokens.tokenHash, digest(refresh_token)));
    assert.ok(initial);
    assert.equal(initial.used, false);
    await db.update(agentGrants).set({ expiresAt: new Date(1) }).where(row);
    assert.equal((await call("list_trackable_projects")).status, 401);
    // A new authorization must not clean up a family with a live refresh token.
    assert.equal((await begin()).status, 200);
    const conflict = digest(randomSecret());
    await db.insert(agentRefreshTokens).values({ tokenHash: conflict, grantId: initial.grantId,
      generation: 1, expiresAt: initial.expiresAt });
    assert.equal((await refresh(refresh_token)).status, 503);
    const [retryable] = await db.select().from(agentRefreshTokens).where(eq(agentRefreshTokens.tokenHash, digest(refresh_token)));
    assert.equal(retryable?.used, false);
    await db.delete(agentRefreshTokens).where(eq(agentRefreshTokens.tokenHash, conflict));

    const renewed = await refresh(refresh_token);
    assert.equal(renewed.status, 200);
    const next = await renewed.json();
    assert.equal(next.scope, "projects:read");
    assert.notEqual(next.access_token, token);
    assert.notEqual(next.refresh_token, refresh_token);
    assert.equal((await call("list_trackable_projects")).status, 401);
    assert.equal((await call("list_trackable_projects", next.access_token)).status, 200);
    assert.equal((await call("list_entries", next.access_token)).status, 404);
    const competing = await Promise.all([refresh(next.refresh_token), refresh(next.refresh_token)]);
    assert.deepEqual(competing.map(r => r.status).sort(), [200, 400]);
    const winner = await competing.find(r => r.status === 200)!.json();
    assert.equal((await call("list_trackable_projects", winner.access_token)).status, 401);
    assert.equal((await refresh(winner.refresh_token)).status, 400);
    assert.equal((await refresh(refresh_token)).status, 400);

    async function mint(legacy?: "handle" | "code", scope = "projects:read") {
      const page = await begin({ scope });
      const consent = (await page.text()).match(/name="consent" value="([^"]+)"/)?.[1];
      assert.ok(consent);
      if (legacy === "handle") {
        await db.update(agentGrants).set({ consentHash: digest(consent) })
          .where(eq(agentGrants.consentHash, digest("agent-refresh-consent:" + consent)));
      }
      const accepted = await post("authorize", { decision: "allow", consent });
      const code = new URL(accepted.headers.get("location")!).searchParams.get("code")!;
      if (legacy === "code") {
        await db.update(agentGrants).set({ codeHash: digest(code) })
          .where(eq(agentGrants.codeHash, digest("agent-refresh-code:" + code)));
      }
      const result = await post("token", { ...registration, code, grant_type: "authorization_code", code_verifier: verifier });
      assert.equal(result.status, 200);
      return { ...await result.json(), code };
    }
    assert.equal((await mint("handle")).refresh_token, undefined);
    assert.equal((await mint("code")).refresh_token, undefined);
    const replay = await mint();
    await db.update(agentGrants).set({ expiresAt: new Date(1) }).where(eq(agentGrants.tokenHash, digest(replay.access_token)));
    assert.equal((await post("token", { ...registration, code: replay.code, grant_type: "authorization_code", code_verifier: verifier })).status, 400);
    assert.equal((await refresh(replay.refresh_token)).status, 400);
    const short = await mint();
    await db.update(agentRefreshTokens).set({ expiresAt: new Date(1) })
      .where(eq(agentRefreshTokens.tokenHash, digest(short.refresh_token)));
    assert.equal((await refresh(short.refresh_token)).status, 400);
    const revocable = await mint();
    assert.equal((await post("revoke", { client_id: chatGPT.client, token: revocable.refresh_token })).status, 200);
    assert.equal((await call("list_trackable_projects", revocable.access_token)).status, 401);
    assert.equal((await refresh(revocable.refresh_token)).status, 400);
    const old = await mint();
    assert.deepEqual((await (await call(undefined, old.access_token)).json()).result.tools.map((tool: {name: string}) => tool.name),
      ["list_trackable_projects"]);
    assert.equal((await call("create_client", old.access_token)).status, 404);
    process.env.AGENT_CHATGPT_WRITES = "enabled";
    t.after(() => { delete process.env.AGENT_CHATGPT_WRITES; });
    const advertised = (await (await call(undefined, old.access_token)).json()).result.tools;
    assert.deepEqual(advertised.map((tool: {name: string}) => tool.name).sort(),
      ["create_client", "create_project", "list_clients", "list_trackable_projects", "read_timer", "start_timer", "stop_timer"]);
    const create = advertised.find((tool: {name: string}) => tool.name === "create_client");
    assert.deepEqual(create.securitySchemes, [{type: "oauth2", scopes: ["clients:create"]}]);
    assert.deepEqual(create._meta.securitySchemes, create.securitySchemes);
    const missing = await call("create_client", old.access_token);
    assert.equal(missing.status, 200);
    const challenge = missing.headers.get("WWW-Authenticate")!;
    assert.match(challenge, /error="insufficient_scope"/);
    const requested = challenge.match(/scope="([^"]+)"/)?.[1];
    assert.equal(requested, "projects:read clients:create");
    const denied = (await missing.json()).result;
    assert.equal(denied.isError, true);
    assert.deepEqual(denied._meta["mcp/www_authenticate"], [challenge]);
    assert.equal(denied.structuredContent, undefined);
    await db.update(agentGrants).set({ expiresAt: new Date(1) }).where(eq(agentGrants.tokenHash, digest(short.access_token)));
    const discoveryRequest = (method: string, authorization?: string) => agentRequest(new Request(origin + "/mcp", {
      method: "POST", headers: { ...headers, "content-type": "application/json",
        ...(authorization === undefined ? {} : { authorization }) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }),
    }), () => db, "/mcp");
    const pilotScope = "projects:read clients:read timer:read clients:create projects:create timer:start timer:stop";
    let freshScope = "";
    for (const method of ["initialize", "tools/list"]) {
      const response = await discoveryRequest(method);
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { error: 401 });
      freshScope = response.headers.get("WWW-Authenticate")!.match(/scope="([^"]+)"/)![1];
      assert.equal(freshScope, pilotScope);
    }
    const invalid = await discoveryRequest("initialize", "Bearer invalid");
    assert.equal(invalid.status, 401);
    assert.match(invalid.headers.get("WWW-Authenticate")!, /scope="projects:read".*invalid_token/);
    const expired = await call(undefined, short.access_token);
    assert.equal(expired.status, 401);
    assert.match(expired.headers.get("WWW-Authenticate")!, /scope="projects:read".*invalid_token/);
    delete process.env.AGENT_CHATGPT_WRITES;
    assert.match((await discoveryRequest("initialize")).headers.get("WWW-Authenticate")!, /scope="projects:read"/);
    assert.equal((await begin({ scope: freshScope })).status, 400);
    process.env.AGENT_CHATGPT_WRITES = "enabled";
    assert.equal((await begin({ scope: freshScope + " csv:read" })).status, 400);
    const refusal = (await (await begin({ scope: freshScope })).text()).match(/name="consent" value="([^"]+)"/)![1];
    const refused = await post("authorize", { decision: "deny", consent: refusal });
    assert.equal(refused.status, 303);
    const refusedRedirect = new URL(refused.headers.get("location")!);
    assert.equal(refusedRedirect.searchParams.get("error"), "access_denied");
    assert.equal(refusedRedirect.searchParams.has("code"), false);
    assert.equal((await post("authorize", { decision: "allow", consent: refusal })).status, 400);
    const targeted = await call("create_client", short.access_token);
    assert.equal(targeted.status, 401);
    assert.match(targeted.headers.get("WWW-Authenticate")!, /scope="clients:create".*invalid_token/);
    const stepped = await mint(undefined, requested);
    assert.equal((await (await call("create_client", old.access_token)).json()).result.isError, true);
    assert.equal((await refresh(old.refresh_token, { scope: "projects:read clients:create" })).status, 400);
    const writer = await mint(undefined, freshScope);
    assert.equal(writer.scope, freshScope);
    assert.equal((await call("export_csv", writer.access_token)).status, 404);
    const listed = (await (await call(undefined, writer.access_token)).json()).result.tools;
    assert.deepEqual(listed.map((t: {name: string}) => t.name).sort(),
      ["create_client","create_project","list_clients","list_trackable_projects","read_timer","start_timer","stop_timer"]);

    async function propose(name: string, args: Record<string, unknown>, bearer = writer.access_token) {
      const request = new Request(origin + "/mcp", { method: "POST",
        headers: { ...headers, authorization: "Bearer " + bearer, "content-type": "application/json",
          accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
      return agentRequest(request, () => db, "/mcp");
    }
    const limitedArgs = { requestId: randomUUID(), name: "Scoped fixture" };
    assert.equal((await (await propose("create_client", limitedArgs, old.access_token)).json()).result.isError, true);
    assert.equal((await db.select().from(agentActions).where(eq(agentActions.id, limitedArgs.requestId))).length, 0);
    const scoped = (await (await propose("create_client", limitedArgs, stepped.access_token)).json()).result.structuredContent;
    assert.equal(scoped.approvalUrl, origin + "/agent/actions/" + limitedArgs.requestId);
    const get = (id: string, browser = secret) => reviewAction(new Request(origin + "/agent/actions/" + id), () => db, id, browser);
    async function confirmation(id: string) {
      const page = await get(id);
      assert.equal(page.status, 200);
      const proof = (await page.text()).match(/name="confirmation" value="([^"]+)"/)?.[1];
      assert.ok(proof);
      return proof;
    }
    const approve = (id: string, proof: string, from = origin) => reviewAction(new Request(origin + "/agent/actions/" + id, {
      method: "POST", headers: { origin: from }, body: new URLSearchParams({ decision: "approve", confirmation: proof }),
    }), () => db, id, secret);
    const createClient = { requestId: randomUUID(), name: "<Synthetic & client>" };
    const clientReply = (await (await propose("create_client", createClient)).json()).result.structuredContent;
    assert.equal(clientReply.approvalUrl, origin + "/agent/actions/" + createClient.requestId);
    assert.equal((await (await propose("create_client", createClient)).json()).result.structuredContent.approvalUrl, clientReply.approvalUrl);
    assert.equal((await (await propose("create_client", { ...createClient, name: "Changed" })).json()).result.isError, true);
    assert.equal((await (await propose("create_client", { ...createClient, workspaceId: randomUUID() })).json()).result.isError, true);
    const review = await get(createClient.requestId);
    const reviewHtml = await review.text();
    assert.match(reviewHtml, /&lt;Synthetic &amp; client&gt;/);
    assert.match(reviewHtml, /<h1>Review client creation<\/h1>/);
    assert.match(reviewHtml, /href="\/">Leave without approving/);
    assert.deepEqual((await (await call("list_clients", writer.access_token)).json()).result.structuredContent.clients, []);
    const stranger = await auth.complete("https://accounts.google.com", randomUUID(), null);
    const strangerAccount = await auth.current(stranger.secret, "web");
    t.after(async () => {
      const other = connectDatabase(process.env.DATABASE_URL!);
      try {
        await other.db.delete(workspaces).where(eq(workspaces.id, strangerAccount!.workspaceId));
        await other.db.delete(users).where(eq(users.id, strangerAccount!.userId));
      } finally { await other.close(); }
    });
    assert.equal((await get(createClient.requestId, stranger.secret)).status, 404);
    const clientProof = await confirmation(createClient.requestId);
    assert.equal((await approve(createClient.requestId, clientProof, "https://other.example")).status, 403);
    assert.equal((await approve(createClient.requestId, "invalid")).status, 409);
    assert.deepEqual((await Promise.all([approve(createClient.requestId, clientProof), approve(createClient.requestId, clientProof)]))
      .map(r => r.status), [200, 200]);
    assert.equal((await (await call("list_clients", writer.access_token)).json()).result.structuredContent.clients.length, 1);

    const duplicateId = randomUUID();
    await propose("create_client", { ...createClient, requestId: duplicateId });
    assert.equal((await approve(duplicateId, await confirmation(duplicateId))).status, 409);
    const projectId = randomUUID();
    await propose("create_project", { requestId: projectId, name: "Synthetic human project", clientId: createClient.requestId });
    assert.equal((await approve(projectId, await confirmation(projectId))).status, 200);
    const startId = randomUUID();
    const ungrantedTimer = await propose("start_timer", { requestId: startId, projectId }, stepped.access_token);
    assert.equal(ungrantedTimer.status, 200);
    assert.match(ungrantedTimer.headers.get("WWW-Authenticate")!, /scope="projects:read clients:create timer:start"/);
    assert.equal((await ungrantedTimer.json()).result.isError, true);
    assert.equal((await db.select().from(agentActions).where(eq(agentActions.id, startId))).length, 0);
    await propose("start_timer", { requestId: startId, projectId });
    assert.equal((await (await call("read_timer", writer.access_token)).json()).result.structuredContent.active, null);
    const startProof = await confirmation(startId);
    assert.equal((await approve(startId, startProof)).status, 200);
    const active = (await (await call("read_timer", writer.access_token)).json()).result.structuredContent.active;
    assert.equal(active.projectId, projectId);
    const staleId = randomUUID();
    await propose("stop_timer", { requestId: staleId, sessionId: active.sessionId, version: active.version + 1 });
    assert.equal((await get(staleId)).status, 409);
    const stopId = randomUUID();
    await propose("stop_timer", { requestId: stopId, sessionId: active.sessionId, version: active.version });
    const stopProof = await confirmation(stopId);
    assert.deepEqual((await Promise.all([approve(stopId, stopProof), approve(stopId, stopProof)])).map(r => r.status), [200, 200]);
    assert.equal((await (await call("read_timer", writer.access_token)).json()).result.structuredContent.active, null);
    const result = (await (await propose("stop_timer", { requestId: stopId, sessionId: active.sessionId,
      version: active.version })).json()).result.structuredContent.result;
    assert.ok(result.entryId);
    assert.equal((await db.select().from(timerEntries).where(eq(timerEntries.workspaceId, account.workspaceId))).length, 1);
    const expiredId = randomUUID();
    await propose("create_client", { requestId: expiredId, name: "Expiring proposal" });
    const oldProof = await confirmation(expiredId);
    await db.update(agentActions).set({ expiresAt: new Date(1) }).where(eq(agentActions.id, expiredId));
    assert.equal((await approve(expiredId, oldProof)).status, 404);
    await propose("create_client", { requestId: expiredId, name: "Expiring proposal" });
    assert.equal((await approve(expiredId, oldProof)).status, 409);
    const revokeId = randomUUID();
    await propose("create_client", { requestId: revokeId, name: "Revoked proposal" });
    const revokeProof = await confirmation(revokeId);
    await db.update(agentGrants).set({ expiresAt: new Date(1) }).where(eq(agentGrants.tokenHash, digest(writer.access_token)));
    assert.equal((await approve(revokeId, revokeProof)).status, 404);
    assert.equal((await post("revoke", { client_id: chatGPT.client, token: writer.refresh_token })).status, 200);
    assert.equal((await approve(revokeId, revokeProof)).status, 404);
    const racer = await mint(undefined, "projects:read clients:create");
    const raceId = randomUUID();
    await propose("create_client", { requestId: raceId, name: "Approval revocation race" }, racer.access_token);
    const raceProof = await confirmation(raceId);
    const [approvedRace, revokedRace] = await Promise.all([approve(raceId, raceProof),
      post("revoke", { client_id: chatGPT.client, token: racer.refresh_token })]);
    assert.ok([200, 404].includes(approvedRace.status));
    assert.equal(revokedRace.status, 200);
    assert.equal((await approve(raceId, raceProof)).status, 404);
    const stillValid = await mint(undefined, "projects:read clients:create");
    delete process.env.AGENT_CHATGPT_WRITES;
    assert.equal((await refresh(stillValid.refresh_token)).status, 400);
    assert.equal((await call("list_trackable_projects", old.access_token)).status, 200);
    const end = await mint();
    const session = await auth.authenticatedSession(secret, "web");
    assert.ok(session);
    const sessionRow = eq(sessions.id, session.sessionId);
    const [saved] = await db.select().from(sessions).where(sessionRow);
    assert.ok(saved);
    await db.update(sessions).set({ expiresAt: new Date(1) }).where(sessionRow);
    assert.equal((await refresh(end.refresh_token)).status, 400);
    await db.update(sessions).set({ expiresAt: saved.expiresAt }).where(sessionRow);
    await auth.revokeWeb(secret);
    assert.equal((await refresh(end.refresh_token)).status, 400);
    assert.equal((await call("list_trackable_projects", end.access_token)).status, 401);
  }
});
