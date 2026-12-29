import { and, eq, sql } from "drizzle-orm";
import type { Database } from "./database.ts";
import { agentUsage, identities, workspaces } from "./schema.ts";

export function agentConfig(env: NodeJS.ProcessEnv) {
  const { MINUFORM_PUBLIC_ORIGIN: origin, AGENT_ISSUER: issuer, AGENT_INTROSPECTION_URL: endpoint,
    AGENT_INTROSPECTION_BASIC: basic, AGENT_CLIENT_ID: client } = env;
  if (!origin || !issuer || !endpoint || !basic || !client) return;
  if (new URL(origin).origin !== origin || !origin.startsWith("https://") ||
    !issuer.startsWith("https://") || new URL(issuer).origin !== new URL(endpoint).origin ||
    new URL(issuer).search || new URL(issuer).hash) return;
  return { origin, issuer, endpoint, basic, client };
}

type Config = NonNullable<ReturnType<typeof agentConfig>>;

// RFC 7662. The issuer must bind the federated subject and check grant revocation
// on every introspection. Never forward desktop secrets, cookies or ID tokens.
export async function authorizeAgent(db: Database, config: Config, resource: string, header: string | null) {
  const token = header?.match(/^Bearer (mfa_[a-zA-Z0-9_-]{32,512})$/i)?.[1];
  if (!token || token.length === 43) return 401;
  const response = await fetch(config.endpoint, {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(4000),
    headers: { Authorization: "Basic " + config.basic },
    body: new URLSearchParams({ token, token_type_hint: "access_token" }),
  });
  if (!response.ok) return 503;
  const data = await response.json();
  const now = Date.now() / 1000;
  if (data?.active !== true || data.iss !== config.issuer || data.aud !== resource ||
    data.client_id !== config.client || data.token_type !== "Bearer" || data.token_use !== "access" ||
    !Number.isSafeInteger(data.exp) || data.exp <= now ||
    (data.nbf !== undefined && (!Number.isSafeInteger(data.nbf) || data.nbf > now)) ||
    typeof data.scope !== "string" || typeof data.sub !== "string" || !data.sub ||
    typeof data.google_sub !== "string" || !data.google_sub) return 401;

  const [owner] = await db.select({ userId: identities.userId, workspaceId: workspaces.id })
    .from(identities).innerJoin(workspaces, eq(identities.userId, workspaces.ownerId))
    .where(and(eq(identities.issuer, "https://accounts.google.com"), eq(identities.subject, data.google_sub)));
  if (!owner || owner.userId !== data.sub) return 401;
  const minute = sql`date_trunc('minute', now())`;
  const [allowed] = await db.insert(agentUsage).values({ userId: owner.userId, minute, calls: 1 })
    .onConflictDoUpdate({ target: agentUsage.userId, set: {
      minute, calls: sql`case when ${agentUsage.minute} < ${minute} then 1 else ${agentUsage.calls} + 1 end`,
    }, setWhere: sql`${agentUsage.minute} < ${minute} or (${agentUsage.minute} = ${minute} and ${agentUsage.calls} < 60)` })
    .returning({ calls: agentUsage.calls });
  if (!allowed) return 429;
  return { ...owner, scopes: new Set<string>(data.scope.split(" ")), expires: data.exp * 1000 };
}
