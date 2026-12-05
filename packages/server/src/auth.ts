import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type { AuthAccount, DesktopCredentials, DesktopRefreshResult } from "@minuform/contracts";
import type { Database } from "./database.ts";
import { desktopCodes, desktopRefreshTokens, identities, loginAttempts, sessions, users, workspaces } from "./schema.ts";

const minute = 60_000;
const day = 24 * 60 * minute;
const deadline = (ms: number) => new Date(Date.now() + ms);
export const randomSecret = () => randomBytes(32).toString("base64url");
export const secretPattern = /^[A-Za-z0-9_-]{43}$/;
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function personalAccount(tx: Transaction, issuer: string, subject: string) {
  // Serialize first use on both surfaces before creating any dependent records.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify([issuer, subject])}, 0))`);
  const [identity] = await tx.select().from(identities)
    .where(and(eq(identities.issuer, issuer), eq(identities.subject, subject)));
  if (identity) return identity.userId;

  const userId = randomUUID();
  await tx.insert(users).values({ id: userId });
  await tx.insert(identities).values({ issuer, subject, userId });
  await tx.insert(workspaces).values({ id: randomUUID(), ownerId: userId });
  return userId;
}

async function accountCredentials(tx: Transaction, userId: string, tokens: {
  accessToken: string; refreshToken: string;
}): Promise<DesktopCredentials> {
  const [workspace] = await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.ownerId, userId));
  return { ...tokens, userId, workspaceId: workspace.id };
}

async function desktopCredentials(tx: Transaction, sessionId: string, userId: string,
  { accessToken, refreshToken } = { accessToken: randomSecret(), refreshToken: randomSecret() },
): Promise<DesktopCredentials> {
  await tx.update(sessions).set({ accessHash: hash(accessToken), accessExpiresAt: deadline(10 * minute) })
    .where(eq(sessions.id, sessionId));
  await tx.insert(desktopRefreshTokens).values({ hash: hash(refreshToken), sessionId });
  return accountCredentials(tx, userId, { accessToken, refreshToken });
}

export function authService(db: Database) {
  async function authenticatedSession(secret: string, kind: "web" | "desktop") {
    const [account] = await db.select({ sessionId: sessions.id, userId: sessions.userId, workspaceId: workspaces.id })
      .from(sessions).innerJoin(workspaces, eq(sessions.userId, workspaces.ownerId))
      .where(and(eq(sessions.accessHash, hash(secret)), eq(sessions.kind, kind), isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date()), gt(sessions.accessExpiresAt, new Date())));
    return account;
  }

  return {
    async begin(challenge?: string) {
      const state = (challenge ? "d" : "w") + randomSecret().slice(1);
      const browser = randomSecret();
      const nonce = randomSecret();
      await db.transaction(async tx => {
        await tx.delete(loginAttempts).where(lt(loginAttempts.expiresAt, new Date()));
        await tx.delete(desktopCodes).where(lt(desktopCodes.expiresAt, new Date()));
        await tx.insert(loginAttempts).values({
          stateHash: hash(state), browserHash: hash(browser), nonce, challenge, expiresAt: deadline(10 * minute),
        });
      });
      return { state, browser, nonce };
    },
    async consumeAttempt(state: string, browser: string) {
      const [attempt] = await db.delete(loginAttempts).where(and(
        eq(loginAttempts.stateHash, hash(state)),
        eq(loginAttempts.browserHash, hash(browser)),
        gt(loginAttempts.expiresAt, new Date()),
      )).returning();
      return attempt;
    },
    async complete(issuer: string, subject: string, challenge: string | null) {
      return db.transaction(async tx => {
        const userId = await personalAccount(tx, issuer, subject);
        const secret = randomSecret();
        if (challenge) {
          await tx.insert(desktopCodes).values({ hash: hash(secret), challenge, userId, expiresAt: deadline(minute) });
          return { kind: "desktop", secret } as const;
        }
        await tx.insert(sessions).values({
          id: randomUUID(), userId, kind: "web", accessHash: hash(secret),
          accessExpiresAt: deadline(7 * day), expiresAt: deadline(7 * day),
        });
        return { kind: "web", secret } as const;
      });
    },
    async exchange(code: string, verifier: string) {
      return db.transaction(async tx => {
        const [grant] = await tx.delete(desktopCodes).where(and(
          eq(desktopCodes.hash, hash(code)), eq(desktopCodes.challenge, hash(verifier)),
          gt(desktopCodes.expiresAt, new Date()),
        )).returning();
        if (!grant) return;
        const sessionId = randomUUID();
        await tx.insert(sessions).values({
          id: sessionId, userId: grant.userId, kind: "desktop", accessHash: hash(randomSecret()),
          accessExpiresAt: new Date(), expiresAt: deadline(30 * day),
        });
        return desktopCredentials(tx, sessionId, grant.userId);
      });
    },
    async refresh(refreshToken: string, operation: string): Promise<DesktopRefreshResult> {
      // The client persists the operation secret before sending. Neither secret is stored here.
      const derive = (kind: string) => createHmac("sha256", refreshToken)
        .update(`minuform/refresh/v1/${kind}/${operation}`).digest("base64url");
      const next = { accessToken: derive("access"), refreshToken: derive("refresh") };
      const tokenHash = hash(refreshToken);
      const operationHash = hash(operation);
      return db.transaction(async tx => {
        const [token] = await tx.select({ sessionId: desktopRefreshTokens.sessionId })
          .from(desktopRefreshTokens).where(eq(desktopRefreshTokens.hash, tokenHash));
        if (!token) return { status: "revoked" };
        const [session] = await tx.select().from(sessions).where(eq(sessions.id, token.sessionId)).for("update");
        if (!session || session.revokedAt) return { status: "revoked" };
        if (session.expiresAt <= new Date()) return { status: "expired" };

        const [used] = await tx.update(desktopRefreshTokens).set({ usedAt: new Date(), operationHash })
          .where(and(eq(desktopRefreshTokens.hash, tokenHash), isNull(desktopRefreshTokens.usedAt))).returning();
        if (used) return { status: "active", ...await desktopCredentials(tx, session.id, session.userId, next) };

        const [previous] = await tx.select({ operationHash: desktopRefreshTokens.operationHash })
          .from(desktopRefreshTokens).where(eq(desktopRefreshTokens.hash, tokenHash));
        if (previous?.operationHash === operationHash) {
          if (session.accessHash !== hash(next.accessToken)) return { status: "expired" };
          return { status: "active", ...await accountCredentials(tx, session.userId, next) };
        }

        await tx.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, session.id));
        return { status: "revoked" };
      });
    },
    async current(secret: string, kind: "web" | "desktop"): Promise<AuthAccount | undefined> {
      const account = await authenticatedSession(secret, kind);
      if (account) return { userId: account.userId, workspaceId: account.workspaceId };
    },
    authenticatedSession,
    async revokeWeb(secret: string) {
      await db.update(sessions).set({ revokedAt: new Date() })
        .where(and(eq(sessions.accessHash, hash(secret)), eq(sessions.kind, "web"), isNull(sessions.revokedAt)));
    },
    async revokeDesktop(refreshToken: string) {
      const [token] = await db.select().from(desktopRefreshTokens)
        .where(eq(desktopRefreshTokens.hash, hash(refreshToken)));
      if (token) await db.update(sessions).set({ revokedAt: new Date() })
        .where(and(eq(sessions.id, token.sessionId), isNull(sessions.revokedAt)));
    },
  };
}
