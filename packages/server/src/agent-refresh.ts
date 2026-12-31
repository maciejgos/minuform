import { randomBytes } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { validPilotScopes } from "./agent-pilot.ts";
import { digest, liveSession, registered, type Config } from "./agent-auth.ts";
import type { Database } from "./database.ts";
import { agentGrants as grants, agentRefreshTokens as tokens, sessions } from "./schema.ts";

export const accessSeconds = 900;
const familyLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const maxGeneration = 1023;

async function issue(db: Database, grantId: string, generation: number, expiresAt: Date) {
  const secret = "rt_" + randomBytes(32).toString("hex");
  await db.insert(tokens).values({ tokenHash: digest(secret), grantId, generation, expiresAt });
  return secret;
}

export function initialRefresh(db: Database, grantId: string, sessionEnd: Date) {
  return issue(db, grantId, 0, new Date(Math.min(sessionEnd.getTime(), Date.now() + familyLifetimeMs)));
}

export async function rotateRefresh(db: Database, config: Config, secret: string, resource: string, requestedScopes?: string[]) {
  return db.transaction(async tx => {
    const hash = digest(secret);
    const [match] = await tx.select({ grantId: tokens.grantId }).from(tokens).where(eq(tokens.tokenHash, hash));
    if (!match) return;
    const [grant] = await tx.select({ id: grants.id, scope: grants.scope })
      .from(grants).innerJoin(sessions, eq(grants.sessionId, sessions.id))
      .where(and(eq(grants.id, match.grantId), registered(config), eq(grants.resource, resource),
        config.pilotUser ? eq(sessions.userId, config.pilotUser) : undefined, liveSession()))
      .for("update", { of: [grants, sessions] });
    if (!grant || !validPilotScopes(config.writes, grant.scope)) return;
    // Re-read after acquiring the family lock. A competing request may have
    // rotated the token while this transaction was waiting for that lock.
    const [token] = await tx.select().from(tokens)
      .where(and(eq(tokens.tokenHash, hash), eq(tokens.grantId, grant.id), gt(tokens.expiresAt, sql`now()`)));
    if (!token) return;
    if (token.used || token.generation >= maxGeneration) {
      await tx.delete(grants).where(eq(grants.id, grant.id));
      return;
    }
    if (requestedScopes && (requestedScopes.length !== grant.scope.length ||
        requestedScopes.some(scope => !grant.scope.includes(scope)))) return "invalid_scope" as const;
    await tx.update(tokens).set({ used: true }).where(eq(tokens.tokenHash, hash));
    const refreshToken = await issue(tx, grant.id, token.generation + 1, token.expiresAt);
    const accessToken = randomBytes(32).toString("hex");
    await tx.update(grants).set({ tokenHash: digest(accessToken), expiresAt: new Date(Date.now() + accessSeconds * 1000) })
      .where(eq(grants.id, grant.id));
    return { access_token: accessToken, token_type: "Bearer", expires_in: accessSeconds,
      refresh_token: refreshToken, scope: grant.scope.join(" ") };
  });
}
