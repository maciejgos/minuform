import { agentPage, escapeHtml } from "./agent-page.ts";
import { pilotScopes, validPilotScopes, writeScopes } from "./agent-pilot.ts";
import { chatGPT, checkChatGPTClient } from "./chatgpt-client.ts";
import { randomUUID } from "node:crypto";
import OAuth from "@node-oauth/oauth2-server";
import { and, eq, exists, gt, inArray, lt, notExists, or, sql } from "drizzle-orm";
import { admit, agentConfig, digest, liveSession, registered, type Config } from "./agent-auth.ts";
import { accessSeconds, initialRefresh, rotateRefresh } from "./agent-refresh.ts";
import { boundedText } from "./agent-body.ts";
import { operations } from "./agent-tools.ts";
import { authService, randomSecret } from "./auth.ts";
import type { Database } from "./database.ts";
import { agentGrants as grants, agentRefreshTokens as refreshTokens, sessions } from "./schema.ts";

const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const error = (status = 400, error = "invalid_request") => Response.json({ error }, { status, headers });
const permissions = new Map<string, string>(Object.values(operations).map(([scope, , description]) => [scope, description]));
for (const [action, scope] of Object.entries(writeScopes)) {
  permissions.set(scope, `Request ${action.replaceAll("_", " ")} for human approval in Minuform.`);
}
const validScopes = (scopes?: string[]) => !!scopes?.length && scopes.every(scope => permissions.has(scope));
const resources = (config: Config) => config.pinned ? [config.origin + "/mcp"] : [config.origin + "/mcp", config.origin + "/api/v1/agent"];
type Grant = typeof grants.$inferSelect;

// Legacy consent promised access only. Domain-separated hashes preserve that
// promise through a deployment containing outstanding handles or codes.
const refreshConsentHash = (handle: string) => digest("agent-refresh-consent:" + handle);
const refreshCodeHash = (code: string) => digest("agent-refresh-code:" + code);

export function discovery(request: Request) {
  const config = agentConfig(process.env, request);
  if (!config) return error(503, "temporarily_unavailable");
  const issuer = config.origin;
  return Response.json({ issuer, authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: config.pinned, authorization_endpoint: issuer + "/oauth/authorize",
    token_endpoint: issuer + "/oauth/token", revocation_endpoint: issuer + "/oauth/revoke",
    response_types_supported: ["code"], grant_types_supported: config.pinned ? ["authorization_code", "refresh_token"] : ["authorization_code"],
    token_endpoint_auth_methods_supported: ["none"], revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"], scopes_supported: config.pinned ? pilotScopes(config.writes) : Object.values(operations).map(([scope]) => scope) }, { headers });
}

// Authorization and exchange each hold the corresponding grant row lock.
// Only digests of consent handles, authorization codes and access tokens persist.
function provider(db: Database, config: Config, grant: Grant, permitsRefresh: boolean) {
  const client = { id: config.client, grants: ["authorization_code"], redirectUris: [config.redirect] };
  const user = { id: grant.sessionId };
  const row = eq(grants.id, grant.id);
  const codeHash = permitsRefresh ? refreshCodeHash : digest;
  const model: OAuth.AuthorizationCodeModel = {
    async getClient(id, secret) { return id === client.id && !secret ? client : false; },
    async validateScope(_user, _client, scopes) { return (config.pinned ? validPilotScopes(config.writes, scopes ?? []) : validScopes(scopes)) ? scopes : false; },
    async saveAuthorizationCode(code) {
      await db.update(grants).set({ codeHash: codeHash(code.authorizationCode), consentHash: null,
        expiresAt: code.expiresAt }).where(row);
      return { ...code, client, user };
    },
    async getAuthorizationCode(code) {
      if (codeHash(code) !== grant.codeHash || grant.consumed) return false;
      return { authorizationCode: code, expiresAt: grant.expiresAt, redirectUri: config.redirect,
        codeChallenge: grant.challenge, codeChallengeMethod: "S256", scope: grant.scope, client, user };
    },
    async revokeAuthorizationCode() {
      const [used] = await db.update(grants).set({ consumed: 1 }).where(and(row, eq(grants.consumed, 0))).returning({ id: grants.id });
      return !!used;
    },
    async saveToken({ accessToken, accessTokenExpiresAt, scope }) {
      if (!accessTokenExpiresAt) return false;
      await db.update(grants).set({ tokenHash: digest(accessToken), expiresAt: accessTokenExpiresAt }).where(row);
      return { accessToken, accessTokenExpiresAt, scope, client, user };
    },
    // Resource authentication uses the joined session and workspace query.
    async getAccessToken() { return false; },
  };
  return new OAuth({ model, requirePKCE: true, accessTokenLifetime: accessSeconds, authorizationCodeLifetime: 60,
    requireClientAuthentication: { authorization_code: false }, authenticateHandler: { handle: () => user } });
}

const permissionCopy: Readonly<Record<string, string>> = {
  "projects:read": "See projects available for tracking.",
  "clients:read": "See clients available for new work.",
  "timer:read": "See your current timer and its status.",
  "clients:create": "Request to create a client.",
  "projects:create": "Request to create a non-billable project.",
  "timer:start": "Request to start a non-billable timer.",
  "timer:stop": "Request to stop a non-billable timer and save the elapsed time.",
};

async function consent(db: Database, config: Config, sessionId: string, params: URLSearchParams) {
  const { client_id, redirect_uri, resource, scope, code_challenge, code_challenge_method, response_type, state } =
    Object.fromEntries(params);
  const scopes = scope?.split(" ");
  if (client_id !== config.client || redirect_uri !== config.redirect || response_type !== "code" ||
    code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(code_challenge ?? "") ||
    !state || !/^[ -~]{1,1024}$/.test(state) || !resources(config).includes(resource)) return error();
  if (!validScopes(scopes) || new Set(scopes).size !== scopes.length) return error(400, "invalid_scope");
  if (config.pinned ? !validPilotScopes(config.writes, scopes) : scopes.some(s => Object.values(writeScopes).some(write => write === s))) return error(400, "invalid_scope");
  if (config.pinned && !await checkChatGPTClient()) return error(503, "temporarily_unavailable");
  const handle = randomSecret();
  await db.delete(grants).where(and(lt(grants.expiresAt, sql`now()`),
    notExists(db.select({ hash: refreshTokens.tokenHash }).from(refreshTokens)
      .where(and(eq(refreshTokens.grantId, grants.id), gt(refreshTokens.expiresAt, sql`now()`))))));
  await db.insert(grants).values({ id: randomUUID(), sessionId, clientId: client_id, redirectUri: redirect_uri,
    resource, scope: scopes, challenge: code_challenge, state, consentHash: config.pinned ? refreshConsentHash(handle) : digest(handle),
    expiresAt: new Date(Date.now() + 300000) });
  const origin = new URL(config.pinned ? chatGPT.client : config.redirect).origin;
  const client = config.pinned ? "ChatGPT" : config.client;
  const reviewsWrites = scopes.some(scope => Object.values<string>(writeScopes).includes(scope));
  return agentPage("access", `Allow ${client} to access Minuform?`, `
    <p class="muted">${config.pinned ? "Verified client origin" : "Redirect origin"}
      <span class="origin">${escapeHtml(origin)}</span></p>
    <h2>Requested permissions</h2>
    <ul class="permissions" role="list">${scopes.map(scope =>
      `<li>${escapeHtml(permissionCopy[scope] ?? permissions.get(scope)!)}</li>`).join("")}</ul>
    ${reviewsWrites ? '<p>Review and approve each requested change separately in Minuform.</p>' : ""}
    <p class="muted">${config.pinned
      ? "ChatGPT can renew 15-minute access for up to seven days while this Minuform session is active."
      : "Access lasts up to 15 minutes."} Sign out of this Minuform session to end access early.</p>
    <form method="post" action="/oauth/authorize"><input type="hidden" name="consent" value="${handle}">
      <button name="decision" value="deny">Deny</button>
      <button class="primary" name="decision" value="allow">Allow access</button>
    </form>`);
}

async function decide(db: Database, config: Config, sessionId: string, params: URLSearchParams) {
  const decision = params.get("decision");
  if (decision !== "allow" && decision !== "deny") return error();
  return db.transaction(async tx => {
    const handle = params.get("consent") ?? "";
    const versioned = config.pinned ? refreshConsentHash(handle) : undefined;
    const legacy = eq(grants.consentHash, digest(handle));
    const [grant] = await tx.select().from(grants).where(and(registered(config), eq(grants.sessionId, sessionId),
      versioned ? or(legacy, eq(grants.consentHash, versioned)) : legacy,
      gt(grants.expiresAt, sql`now()`))).for("update");
    if (!grant || !resources(config).includes(grant.resource) ||
        (config.pinned && !validPilotScopes(config.writes, grant.scope))) return error();
    const redirect = new URL(config.redirect);
    redirect.searchParams.set("state", grant.state);
    redirect.searchParams.set("iss", config.origin);
    if (decision === "deny") {
      await tx.delete(grants).where(eq(grants.id, grant.id));
      redirect.searchParams.set("error", "access_denied");
    } else {
      const query = { client_id: config.client, redirect_uri: config.redirect, response_type: "code",
        scope: grant.scope.join(" "), state: grant.state, code_challenge: grant.challenge, code_challenge_method: "S256" };
      const result = await provider(tx, config, grant, !!versioned && grant.consentHash === versioned).authorize(
        new OAuth.Request({ method: "GET", query, headers: {} }), new OAuth.Response());
      redirect.searchParams.set("code", result.authorizationCode);
    }
    return new Response(null, { status: 303, headers: { ...headers, Location: redirect.href } });
  });
}

async function exchange(db: Database, config: Config, params: URLSearchParams) {
  const body = Object.fromEntries(params);
  if (params.has("scope") || body.grant_type !== "authorization_code" || body.redirect_uri !== config.redirect ||
      !body.code || !body.code_verifier || !resources(config).includes(body.resource)) return error();
  return db.transaction(async tx => {
    const versioned = config.pinned ? refreshCodeHash(body.code) : undefined;
    const legacy = eq(grants.codeHash, digest(body.code));
    const liveFamily = exists(tx.select({ hash: refreshTokens.tokenHash }).from(refreshTokens)
      .where(and(eq(refreshTokens.grantId, grants.id), gt(refreshTokens.expiresAt, sql`now()`))));
    const [row] = await tx.select({ grant: grants, sessionEnd: sql<Date>`least(${sessions.expiresAt}, ${sessions.accessExpiresAt})`.mapWith(sessions.expiresAt) }).from(grants).innerJoin(sessions, eq(grants.sessionId, sessions.id))
      .where(and(versioned ? or(legacy, eq(grants.codeHash, versioned)) : legacy, registered(config), eq(grants.resource, body.resource),
        config.pilotUser ? eq(sessions.userId, config.pilotUser) : undefined,
        liveSession(), or(gt(grants.expiresAt, sql`now()`), and(eq(grants.consumed, 1), liveFamily))))
      .for("update", { of: [grants, sessions] });
    if (!row || (config.pinned && !validPilotScopes(config.writes, row.grant.scope))) {
      return error(400, "invalid_grant");
    }
    if (row.grant.consumed) {
      await tx.delete(grants).where(eq(grants.id, row.grant.id));
      return error(400, "invalid_grant");
    }
    const request = new OAuth.Request({ method: "POST", body, query: {}, headers: {
      "content-type": "application/x-www-form-urlencoded", "content-length": String(params.toString().length),
    } });
    const response = new OAuth.Response();
    const permitsRefresh = !!versioned && row.grant.codeHash === versioned;
    try {
      await provider(tx, config, row.grant, permitsRefresh).token(request, response);
      const refreshToken = permitsRefresh ? await initialRefresh(tx, row.grant.id, row.sessionEnd) : undefined;
      return Response.json(refreshToken ? { ...response.body, refresh_token: refreshToken } : response.body,
        { headers: { ...headers, Pragma: "no-cache" } });
    } catch (cause) {
      // Commit consumption even on failed PKCE validation.
      if (response.status === 400) return error(400, "invalid_grant");
      throw cause;
    }
  });
}

export async function issuerRequest(request: Request, getDatabase: () => Database, endpoint: string, webSecret?: string) {
  try {
    const config = agentConfig(process.env, request);
    if (!config) return error(503, "temporarily_unavailable");
    const db = getDatabase();
    if (!await admit(db, request)) return error(429, "temporarily_unavailable");
    if (request.headers.has("authorization")) return error(400, "invalid_client");
    const get = request.method === "GET";
    if (get && endpoint !== "authorize") return error(405);
    if (!get && request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded") return error();
    const raw = get ? new URL(request.url).search : await boundedText(request);
    if (!raw || raw.length > 8192) return error();
    const params = new URLSearchParams(raw);
    if (new Set(params.keys()).size !== params.size) return error();
    if (endpoint === "authorize") {
      if (!get && request.headers.get("origin") !== config.origin) return error(403, "access_denied");
      const session = webSecret && await authService(db).authenticatedSession(webSecret, "web");
      if (!session) {
        const resume = Buffer.from(params.toString()).toString("base64url");
        if (get && config.pinned && resume.length <= 3000) {
          return agentPage("access", "Sign in to Minuform", `<p>Sign in to review the requested permissions.</p><form method="post" action="/api/v1/auth/google/start">
            <input type="hidden" name="agent_consent" value="${resume}">
            <button>Sign in with Google</button></form>`, 401);
        }
        return agentPage("access", "Sign in to Minuform", '<p><a href="/sign-in" target="_blank" rel="noopener">Sign in</a> in another tab, then reload this page.</p>', 401);
      }
      if (config.pilotUser && session.userId !== config.pilotUser) return error(403, "access_denied");
      return await (get ? consent : decide)(db, config, session.sessionId, params);
    }
    if (params.get("client_id") !== config.client || params.has("client_secret")) return error(400, "invalid_client");
    if (endpoint === "token") {
      if (params.get("grant_type") !== "refresh_token") return await exchange(db, config, params);
      if (!config.pinned) return error(400, "unsupported_grant_type");
      const resource = config.origin + "/mcp";
      if ((params.has("resource") && params.get("resource") !== resource) ||
          (params.has("redirect_uri") && params.get("redirect_uri") !== config.redirect)) return error();
      if (params.has("scope") && !validPilotScopes(config.writes, params.get("scope")!.split(" "))) return error(400, "invalid_scope");
      const token = params.get("refresh_token");
      if (!token || !/^rt_[a-f0-9]{64}$/.test(token)) return error(400, "invalid_grant");
      const result = await rotateRefresh(db, config, token, resource, params.get("scope")?.split(" "));
      return result === "invalid_scope" ? error(400, result) : result
        ? Response.json(result, { headers: { ...headers, Pragma: "no-cache" } }) : error(400, "invalid_grant");
    }
    if (endpoint !== "revoke" || !params.get("token")) return error();
    const hash = digest(params.get("token")!);
    const matches = eq(grants.tokenHash, hash);
    const refresh = config.pinned ? db.select({ id: refreshTokens.grantId }).from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, hash)) : undefined;
    await db.delete(grants).where(and(registered(config),
      refresh ? or(matches, inArray(grants.id, refresh)) : matches));
    return new Response(null, { headers });
  } catch { return error(503, "temporarily_unavailable"); }
}
