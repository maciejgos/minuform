import { validPilotScopes } from "./agent-pilot.ts";
import { chatGPT } from "./chatgpt-client.ts";
import { createHash } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { Database } from "./database.ts";
import { agentGrants as grants, agentLimits, agentUsage, sessions, workspaces } from "./schema.ts";

export const digest = (secret: string) => createHash("sha256").update(secret).digest("base64url");

const hostedOrigin = "https://minuform.vercel.app";

export function agentConfig(env: NodeJS.ProcessEnv, request: Request) {
  const { MINUFORM_PUBLIC_ORIGIN: origin, AGENT_CLIENT_ID: client, AGENT_REDIRECT_URI: redirect } = env;
  if (!origin || !client || !redirect) return;
  const pinned = client === chatGPT.client && redirect === chatGPT.redirect;
  let pilotUser: string | undefined;
  if (env.VERCEL === "1" || env.VERCEL_ENV ||
      (process.env.NODE_ENV !== "development" && process.env.NODE_ENV !== "test")) {
    if (env.VERCEL !== "1" || env.VERCEL_ENV !== "production" ||
        env.AGENT_CHATGPT_PROJECTS !== "enabled" || !pinned || origin !== hostedOrigin ||
        (request.headers.get("host") ?? new URL(request.url).host) !== new URL(hostedOrigin).host) return;
    pilotUser = env.AGENT_CHATGPT_USER_ID;
    if (!pilotUser || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(pilotUser)) return;
  }
  if (!pinned && !/^[a-zA-Z0-9._-]{1,100}$/.test(client)) return;
  const uri = new URL(redirect);
  if (new URL(origin).origin !== origin || !origin.startsWith("https://") || uri.protocol !== "https:" ||
      uri.username || uri.password || uri.search || uri.hash || uri.href !== redirect || /[?#]/.test(redirect)) return;
  return { origin, client, redirect, pinned, pilotUser, writes: pinned && env.AGENT_CHATGPT_WRITES === "enabled" };
}
export type Config = NonNullable<ReturnType<typeof agentConfig>>;

// Bounded cardinality. Only trust the platform's overwritten forwarded header.
export async function admit(db: Database, request: Request) {
  const ip = process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for") : null;
  const bucket = createHash("sha256").update(ip ?? "shared").digest().readUInt16BE();
  const minute = sql`date_trunc('minute', now())`;
  const [allowed] = await db.insert(agentLimits).values({ bucket, minute, calls: 1 })
    .onConflictDoUpdate({ target: agentLimits.bucket, set: {
      minute, calls: sql`case when ${agentLimits.minute} < ${minute} then 1 else ${agentLimits.calls} + 1 end`,
    }, setWhere: sql`${agentLimits.minute} < ${minute} or (${agentLimits.minute} = ${minute} and ${agentLimits.calls} < 300)` })
    .returning({ calls: agentLimits.calls });
  return !!allowed;
}

export const liveSession = () => and(eq(sessions.kind, "web"), isNull(sessions.revokedAt),
  gt(sessions.expiresAt, sql`now()`), gt(sessions.accessExpiresAt, sql`now()`));
export const registered = (config: Config) => and(eq(grants.clientId, config.client), eq(grants.redirectUri, config.redirect));

export async function authorizeAgent(db: Database, config: Config, resource: string, header: string | null) {
  const token = header?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
  if (!token) return 401;
  const [owner] = await db.select({ userId: sessions.userId, workspaceId: workspaces.id, grantId: grants.id,
    scope: grants.scope, expiresAt: grants.expiresAt })
    .from(grants).innerJoin(sessions, eq(grants.sessionId, sessions.id))
    .innerJoin(workspaces, eq(sessions.userId, workspaces.ownerId))
    .where(and(eq(grants.tokenHash, digest(token)), registered(config), eq(grants.resource, resource),
      gt(grants.expiresAt, sql`now()`), liveSession()));
  if (!owner || (config.pilotUser && owner.userId !== config.pilotUser) || (config.pinned && !validPilotScopes(config.writes, owner.scope))) return 401;
  const minute = sql`date_trunc('minute', now())`;
  const [allowed] = await db.insert(agentUsage).values({ userId: owner.userId, minute, calls: 1 })
    .onConflictDoUpdate({ target: agentUsage.userId, set: {
      minute, calls: sql`case when ${agentUsage.minute} < ${minute} then 1 else ${agentUsage.calls} + 1 end`,
    }, setWhere: sql`${agentUsage.minute} < ${minute} or (${agentUsage.minute} = ${minute} and ${agentUsage.calls} < 60)` })
    .returning({ calls: agentUsage.calls });
  if (!allowed) return 429;
  return { ...owner, scopes: new Set(owner.scope), expires: owner.expiresAt.getTime() };
}
