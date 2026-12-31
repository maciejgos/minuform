import { actionTools, isAction, prepareAction } from "./agent-actions.ts";
import { pilotScopes } from "./agent-pilot.ts";
import { boundedText } from "./agent-body.ts";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Database } from "./database.ts";
import { admit, agentConfig, authorizeAgent } from "./agent-auth.ts";
import { operations, runOperation, type Operation } from "./agent-tools.ts";

const names = Object.keys(operations) as Operation[];
const tools = { ...operations, ...actionTools };
type Tool = keyof typeof tools;
const scopes = names.map(name => operations[name][0]);
const headers = { "Cache-Control": "no-store" };
const fail = (status: number, extra = {}) => Response.json({ error: status }, { status, headers: { ...headers, ...extra } });
type Path = "/mcp" | "/api/v1/agent";

export function metadata(path: Path, request: Request) {
  const config = agentConfig(process.env, request);
  if (!config || (config.pinned && path !== "/mcp")) return fail(503);
  return Response.json({ resource: config.origin + path, authorization_servers: [config.origin],
    bearer_methods_supported: ["header"], scopes_supported: config.pinned ? pilotScopes(config.writes) : scopes }, { headers });
}

async function bodyOf(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return;
  try { return JSON.parse(await boundedText(request) ?? ""); } catch { return; }
}

export async function agentRequest(request: Request, getDatabase: () => Database, path: Path, operation?: string) {
  try {
    const config = agentConfig(process.env, request);
    if (!config || (config.pinned && path !== "/mcp")) return fail(503);
    if (request.headers.has("origin") && request.headers.get("origin") !== config.origin) return fail(403);
    const db = getDatabase();
    if (!await admit(db, request)) return fail(429, { "Retry-After": "60" });
    const authorization = request.headers.get("authorization");
    const body = authorization || config.pinned ? await bodyOf(request) : undefined;
    const target = path === "/mcp" ? body?.method === "tools/call" ? body.params?.name : undefined : operation;
    const approvedScopes = pilotScopes(config.writes);
    const approved = config.pinned
      ? (Object.keys(tools) as Tool[]).filter(name => approvedScopes.includes(tools[name][0]))
      : names;
    const grant = await authorizeAgent(db, config, config.origin + path, authorization);
    const challenge = 'Bearer resource_metadata="' + config.origin + '/.well-known/oauth-protected-resource' + path + '"';
    // A fresh link to the private write pilot needs consent for its tool catalog.
    // Stale credentials and individual calls keep their narrower challenges.
    const initialDiscovery = config.pinned && config.writes && path === "/mcp"
      && !request.headers.has("authorization") && request.method === "POST"
      && (body?.method === "initialize" || body?.method === "tools/list");
    const scope = initialDiscovery ? approvedScopes.join(" ") : typeof target === "string" && approved.includes(target as Tool)
      ? tools[target as Tool][0] : "projects:read";
    if (typeof grant === "number") return fail(grant, grant === 401 ? { "WWW-Authenticate": challenge + ', scope="' + scope + '"' + (authorization ? ', error="invalid_token"' : "") } :
      grant === 429 ? { "Retry-After": "60" } : {});
    if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400);
    const permitted = approved.filter(name => grant.scopes.has(tools[name][0]));
    if (target !== undefined && !approved.includes(target)) return fail(404);
    if (!config.pinned && target !== undefined && !permitted.includes(target)) {
      return fail(403, { "WWW-Authenticate": challenge + ', error="insufficient_scope", scope="' + scope + '"' });
    }
    const invoke = (name: Operation, input: unknown) => db.transaction(tx =>
      runOperation(tx, grant, name, input), { isolationLevel: "repeatable read", accessMode: "read only" });
    if (path !== "/mcp") {
      if (!operation) return fail(404);
      const result = await invoke(operation as Operation, body);
      return typeof result === "number" ? fail(result) : Response.json(result, { headers });
    }
    const server = new Server({ name: "minuform", version: "1.0.0" }, { capabilities: { tools: {} } });
    // Only a valid pilot grant sees this static allowlist. Tool discovery does
    // not confer permission to invoke a tool or include any workspace data.
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: (config.pinned ? approved : permitted).map(name => {
      const [scope, schema, description] = tools[name];
      const securitySchemes = [{ type: "oauth2", scopes: [scope] }];
      return { name, description, inputSchema: { ...z.toJSONSchema(schema, { io: "input" }), type: "object" as const },
        annotations: { readOnlyHint: !isAction(name), idempotentHint: true, openWorldHint: false },
        securitySchemes, _meta: { securitySchemes } };
    }) }));
    let stepUp: string | undefined;
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const name = params.name as Tool;
      if (config.pinned && approved.includes(name) && !permitted.includes(name)) {
        // ChatGPT needs the challenge as a tool result. A transport 403 can
        // intercept it and try refreshing the original, narrower grant.
        const requested = [...grant.scopes, tools[name][0]].join(" ");
        stepUp = challenge + ', error="insufficient_scope", error_description="Approve the required Minuform permission", scope="' + requested + '"';
        return { isError: true, content: [{ type: "text", text: "Approve the required Minuform permission." }],
          _meta: { "mcp/www_authenticate": [stepUp] } };
      }
      if (permitted.includes(name)) {
        const result = await (isAction(name) ? prepareAction(db, config, grant, name, params.arguments ?? {})
          : invoke(name, params.arguments ?? {})).catch(() => 503);
        if (typeof result !== "number") return { content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result };
      }
      return { isError: true, content: [{ type: "text", text: "Request rejected. Check Minuform state and permissions." }] };
    });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
      const response = await transport.handleRequest(request, { parsedBody: body });
      response.headers.set("Cache-Control", "no-store");
      if (stepUp) response.headers.set("WWW-Authenticate", stepUp);
      return response;
    } finally { await server.close(); }
  } catch { return fail(503); }
}
