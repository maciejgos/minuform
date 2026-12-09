import { parseRate } from "./catalog.ts";
import { and, eq, sql } from "drizzle-orm";
import type { SyncChange, SyncPage, SyncSnapshot } from "@minuform/contracts";
import type { Database } from "./database.ts";
import { activeTimers, timerEntries, workspaces } from "./schema.ts";
import { timerService } from "./timer.ts";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
const retention = 10_000n;
const pageSize = 100;
const consistent = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

function cursor(workspaceId: string, revision: bigint) {
  return Buffer.from(`1:${workspaceId}:${revision}`).toString("base64url");
}

async function head(tx: Transaction, actorId: string, workspaceId: string) {
  const { rows } = await tx.execute<{ revision: string }>(sql`
    SELECT coalesce(sync_heads.revision, 0)::text AS revision FROM workspaces
    LEFT JOIN sync_heads ON sync_heads.workspace_id = workspaces.id
    WHERE workspaces.id = ${workspaceId} AND workspaces.owner_id = ${actorId}
  `);
  return rows[0] && BigInt(rows[0].revision);
}

export function syncService(db: Database) {
  return {
    bootstrap(actorId: string, workspaceId: string): Promise<SyncSnapshot | undefined> {
      return db.transaction(async tx => {
        const revision = await head(tx, actorId, workspaceId);
        if (revision === undefined) return;
        const [slot] = await tx.select({ active: activeTimers.session }).from(activeTimers)
          .where(and(eq(activeTimers.workspaceId, workspaceId), eq(activeTimers.userId, actorId)));
        const entries = await tx.select({ entry: timerEntries.entry }).from(timerEntries)
          .where(and(eq(timerEntries.workspaceId, workspaceId), eq(timerEntries.userId, actorId),
            sql`(${timerEntries.entry}->>'deleted') is distinct from 'true'`));
        return { cursor: cursor(workspaceId, revision), active: slot?.active ?? null, entries: entries.map(row => row.entry) };
      }, consistent);
    },
    pull(actorId: string, workspaceId: string, token: string): Promise<SyncPage | "cursor_expired" | undefined> {
      return db.transaction(async tx => {
        const revision = await head(tx, actorId, workspaceId);
        if (revision === undefined) return;
        if (!/^[\w-]{1,100}$/.test(token)) return "cursor_expired";
        const [version, scope, position, extra] = Buffer.from(token, "base64url").toString().split(":");
        if (version !== "1" || scope !== workspaceId || extra !== undefined ||
          !/^\d{1,19}$/.test(position)) return "cursor_expired";
        const after = BigInt(position);
        if (after > revision || after < revision - retention) return "cursor_expired";
        const { rows } = await tx.execute<{ revision: string; change: SyncChange }>(sql`
          SELECT revision::text, change FROM sync_changes
          WHERE workspace_id = ${workspaceId} AND revision > ${after.toString()}::bigint
          ORDER BY sync_changes.revision LIMIT ${pageSize}
        `);
        const last = BigInt(rows.at(-1)?.revision ?? after);
        return { cursor: cursor(workspaceId, last), changes: rows.map(row => row.change), hasMore: last < revision };
      }, consistent);
    },
    push(actorId: string, workspaceId: string, input: unknown) {
      if (!input || typeof input !== "object") {
        return { error: { code: "validation", message: "Invalid sync mutation." } };
      }
      const { key, command, occurredAtMs, entryId, sessionId } = input as Record<string, unknown>;
      const expectedRate = parseRate((input as Record<string, unknown>).expectedRate);
      if (("expectedRate" in input && expectedRate === undefined) || typeof key !== "string" || typeof occurredAtMs !== "number" ||
        (entryId !== undefined && typeof entryId !== "string") ||
        (sessionId !== undefined && typeof sessionId !== "string")) {
        return { error: { code: "validation", message: "Invalid sync mutation." } };
      }
      return timerService(db).execute(actorId, workspaceId, key, command, {
        occurredAtMs, entryId: entryId?.toLowerCase(), sessionId: sessionId?.toLowerCase(), expectedRate,
      });
    },
  };
}
