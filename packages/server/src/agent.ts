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
    const body = request.headers.has("authorization") ? await bodyOf(request) : undefined;
    const grant = await authorizeAgent(db, config, config.origin + path, request.headers.get("authorization"));
    const challenge = 'Bearer resource_metadata="' + config.origin + '/.well-known/oauth-protected-resource' + path + '"';
    const scope = operation && Object.hasOwn(operations, operation) ? operations[operation as Operation][0] : "projects:read";
    if (typeof grant === "number") return fail(grant, grant === 401 ? { "WWW-Authenticate": challenge + ', scope="' + scope + '"' } :
      grant === 429 ? { "Retry-After": "60" } : {});
    if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400);
    const available = config.writes && path === "/mcp" ? [...names, ...Object.keys(actionTools) as (keyof typeof actionTools)[]] : names;
    const permitted = available.filter(name => grant.scopes.has(tools[name][0]));
    const target = path === "/mcp" ? body.method === "tools/call" ? body.params?.name : undefined : operation;
    if (target !== undefined && !permitted.includes(target)) {
      if (config.pinned || !names.includes(target)) return fail(404);
      return fail(403, { "WWW-Authenticate": challenge + ', error="insufficient_scope", scope="' + operations[target as Operation][0] + '"' });
    }
    const invoke = (name: Operation, input: unknown) => db.transaction(tx =>
      runOperation(tx, grant, name, input), { isolationLevel: "repeatable read", accessMode: "read only" });
    if (path !== "/mcp") {
      if (!operation) return fail(404);
      const result = await invoke(operation as Operation, body);
      return typeof result === "number" ? fail(result) : Response.json(result, { headers });
    }
    const server = new Server({ name: "minuform", version: "1.0.0" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: permitted.map(name => {
      const [scope, schema, description] = tools[name];
      return { name, description, inputSchema: { ...z.toJSONSchema(schema, { io: "input" }), type: "object" as const },
        annotations: { readOnlyHint: !isAction(name), idempotentHint: true, openWorldHint: false },
        securitySchemes: [{ type: "oauth2", scopes: [scope] }] };
    }) }));
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const name = params.name as Tool;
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
      return response;
    } finally { await server.close(); }
  } catch { return fail(503); }
}
