import { and, eq, gt, isNull } from "drizzle-orm";
import type { AccountSettings, AuthAccount } from "@minuform/contracts";
import type { Database } from "./database.ts";
import { activeTimers, catalogRevisions, sessions, timerEntries, users, workspaces } from "./schema.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function accountService(db: Database) {
  const owner = (account: AuthAccount) => and(eq(workspaces.id, account.workspaceId), eq(workspaces.ownerId, account.userId));

  return {
    async settings({ userId, sessionId }: AuthAccount & { sessionId: string }): Promise<AccountSettings> {
      const active = await db.select({ id: sessions.id, kind: sessions.kind, expiresAt: sessions.expiresAt })
        .from(sessions).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date()))).orderBy(sessions.kind, sessions.id);
      return { userId, sessionId, sessions: active.map(session => ({ ...session, expiresAt: session.expiresAt.toISOString() })) };
    },

    async revoke(userId: string, id: string) {
      if (!uuid.test(id)) return;
      await db.update(sessions).set({ revokedAt: new Date() })
        .where(and(eq(sessions.userId, userId), eq(sessions.id, id), isNull(sessions.revokedAt)));
    },

    async export(account: AuthAccount) {
      return db.transaction(async tx => {
        const [workspace] = await tx.select({ id: workspaces.id, timeZone: workspaces.timeZone,
          preferredCurrency: workspaces.preferredCurrency }).from(workspaces).where(owner(account));
        if (!workspace) return;
        const catalog = await tx.select().from(catalogRevisions).where(eq(catalogRevisions.workspaceId, workspace.id));
        const entries = await tx.select({ entry: timerEntries.entry }).from(timerEntries)
          .where(and(eq(timerEntries.workspaceId, workspace.id), eq(timerEntries.userId, account.userId)));
        const [active] = await tx.select({ session: activeTimers.session }).from(activeTimers)
          .where(and(eq(activeTimers.workspaceId, workspace.id), eq(activeTimers.userId, account.userId)));
        return { version: 1, userId: account.userId, exportedAt: new Date().toISOString(), workspace, catalog,
          entries: entries.map(row => row.entry), activeTimer: active?.session ?? null };
      }, { isolationLevel: "repeatable read", accessMode: "read only" });
    },

    async remove(account: AuthAccount & { sessionId: string }) {
      return db.transaction(async tx => {
        // Timer and sync mutations serialize on the same workspace row.
        const [workspace] = await tx.select({ id: workspaces.id }).from(workspaces).where(owner(account)).for("update");
        if (!workspace) return "missing";
        const [session] = await tx.select({ id: sessions.id }).from(sessions).where(and(
          eq(sessions.id, account.sessionId), eq(sessions.userId, account.userId), isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date()), gt(sessions.accessExpiresAt, new Date()),
        )).for("update");
        if (!session) return "unauthenticated";
        const [active] = await tx.select({ userId: activeTimers.userId }).from(activeTimers)
          .where(and(eq(activeTimers.workspaceId, workspace.id), eq(activeTimers.userId, account.userId)));
        if (active) return "active_timer";
        await tx.delete(workspaces).where(owner(account));
        await tx.delete(users).where(eq(users.id, account.userId));
        return "deleted";
      });
    },
  };
}
