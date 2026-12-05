import { and, eq, sql } from "drizzle-orm";
import type { Workspace, WorkspaceMutation, WorkspaceMutationResult } from "@minuform/contracts";
import { currencyPlaces } from "@minuform/domain/catalog";
import type { Database } from "./database.ts";
import { workspaces, workspaceMutations } from "./schema.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const projection = { id: workspaces.id, timeZone: workspaces.timeZone, version: workspaces.version, preferredCurrency: workspaces.preferredCurrency };

export function workspaceService(db: Database) {
  return {
    async get(actorId: string, workspaceId: string): Promise<Workspace | undefined> {
      if (!uuid.test(actorId) || !uuid.test(workspaceId)) return undefined;
      const [workspace] = await db.select(projection).from(workspaces)
        .where(and(eq(workspaces.id, workspaceId), eq(workspaces.ownerId, actorId)));
      return workspace;
    },

    async update(actorId: string, workspaceId: string, input: WorkspaceMutation): Promise<WorkspaceMutationResult> {
      const { idempotencyKey, expectedVersion, timeZone, preferredCurrency } = input;
      if (!uuid.test(actorId) || !uuid.test(workspaceId) || !uuid.test(idempotencyKey)
        || !Number.isInteger(expectedVersion) || expectedVersion < 1 || expectedVersion >= 2_147_483_647
        || typeof timeZone !== "string" || /^[+-]/.test(timeZone)) {
        return { error: { code: "validation", message: "Invalid workspace mutation" } };
      }
      if (preferredCurrency != null && (typeof preferredCurrency !== "string" || currencyPlaces(preferredCurrency) === undefined)) {
        return { error: { code: "validation", message: "Invalid preferred currency" } };
      }
      try {
        new Intl.DateTimeFormat("en", { timeZone });
      } catch {
        return { error: { code: "validation", message: "Invalid timezone" } };
      }
      const fingerprint = JSON.stringify(preferredCurrency === undefined ? [expectedVersion, timeZone]
        : [expectedVersion, timeZone, preferredCurrency]);
      return db.transaction(async tx => {
        const scope = and(eq(workspaces.id, workspaceId), eq(workspaces.ownerId, actorId));
        // Lock the scoped workspace before looking at the replay log or changing its version.
        const [current] = await tx.select(projection).from(workspaces).where(scope).for("update");
        if (!current) return { error: { code: "not_found", message: "Workspace not found" } };
        const [recorded] = await tx.select().from(workspaceMutations).where(and(
          eq(workspaceMutations.workspaceId, workspaceId), eq(workspaceMutations.key, idempotencyKey),
        ));
        if (recorded) {
          if (recorded.fingerprint === fingerprint) return recorded.result;
          return { error: { code: "idempotency_conflict", message: "Key already used for another request" } };
        }
        let result: WorkspaceMutationResult;
        if (current.version !== expectedVersion) {
          result = { error: { code: "stale_version", message: "Workspace has changed", current } };
        } else {
          const [workspace] = await tx.update(workspaces)
            .set({ timeZone, preferredCurrency, version: sql`${workspaces.version} + 1` }).where(scope).returning(projection);
          result = { workspace };
        }
        await tx.insert(workspaceMutations).values({ workspaceId, key: idempotencyKey, fingerprint, result });
        return result;
      });
    },
  };
}
