import { and, desc, eq, lte, sql } from "drizzle-orm";
import type { CatalogError, CatalogFields, CatalogMutationResponse, CatalogRecord, CatalogResponse, HourlyRate } from "@minuform/contracts";
import { currencyPlaces, resolveWorkCategory } from "@minuform/domain/catalog";
import type { Database } from "./database.ts";
import { catalogMutations, catalogRevisions, workspaces } from "./schema.ts";

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
type Query = Pick<Database, "selectDistinctOn">;

function error(code: CatalogError["code"], message: string) {
  return { error: { code, message } };
}

function parseRate(value: unknown): HourlyRate | null | undefined {
  if (value === null) return null;
  if (typeof value !== "object" || !value || !("hourlyMinor" in value) || !("currency" in value)) return;
  const { hourlyMinor, currency } = value;
  if (typeof hourlyMinor === "number" && Number.isSafeInteger(hourlyMinor) && hourlyMinor >= 0
    && typeof currency === "string" && currencyPlaces(currency) !== undefined) return { hourlyMinor, currency };
}

function parseFields(body: Record<string, unknown>): CatalogFields | undefined {
  if (body.kind === "workspace_rate") {
    const rate = parseRate(body.rate);
    if (rate !== undefined) return { kind: body.kind, rate };
    return;
  }
  if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 120 || typeof body.archived !== "boolean") return;
  const shared = { name: body.name.trim(), archived: body.archived };
  if (body.kind === "client") return { kind: body.kind, ...shared };
  if (body.kind === "task" && typeof body.projectId === "string" && uuid.test(body.projectId)) {
    return { kind: body.kind, ...shared, projectId: body.projectId.toLowerCase() };
  }
  if (body.kind !== "project" || typeof body.description !== "string" || body.description.trim().length > 2_000
    || typeof body.billable !== "boolean") return;
  const clientId = body.clientId === null ? null : typeof body.clientId === "string" && uuid.test(body.clientId)
    ? body.clientId.toLowerCase() : undefined;
  const rate = parseRate(body.rate);
  if (clientId !== undefined && rate !== undefined) {
    return { kind: body.kind, ...shared, clientId, description: body.description.trim(), billable: body.billable, rate };
  }
}

async function recordsAt(db: Query, workspaceId: string, at?: Date): Promise<CatalogRecord[]> {
  const rows = await db.selectDistinctOn([catalogRevisions.id]).from(catalogRevisions)
    .where(and(eq(catalogRevisions.workspaceId, workspaceId), at && lte(catalogRevisions.effectiveAt, at)))
    .orderBy(catalogRevisions.id, desc(catalogRevisions.version));
  return rows.map(({ id, version, effectiveAt, fields }) => ({ id, version, effectiveAt: effectiveAt.toISOString(), ...fields }));
}

function validRelationship(fields: CatalogFields, current: CatalogRecord | undefined, records: CatalogRecord[]) {
  if (fields.kind === "project" && fields.clientId !== null) {
    const client = records.find(record => record.id === fields.clientId);
    return client?.kind === "client" && (!client.archived || (current?.kind === "project" && current.clientId === client.id));
  }
  if (fields.kind === "task") {
    const project = records.find(record => record.id === fields.projectId);
    if (current) return current.kind === "task" && current.projectId === fields.projectId;
    if (project?.kind !== "project" || project.archived) return false;
    return project.clientId === null || records.some(record => record.id === project.clientId && record.kind === "client" && !record.archived);
  }
  return true;
}

export function catalogService(db: Database) {
  const scope = (actorId: string, workspaceId: string) =>
    and(eq(workspaces.id, workspaceId), eq(workspaces.ownerId, actorId));

  return {
    async list(actorId: string, workspaceId: string): Promise<CatalogResponse> {
      if (!uuid.test(actorId) || !uuid.test(workspaceId)) return error("not_found", "Workspace not found");
      const [workspace] = await db.select({ id: workspaces.id }).from(workspaces).where(scope(actorId, workspaceId));
      if (!workspace) return error("not_found", "Workspace not found");
      return { records: await recordsAt(db, workspace.id) };
    },

    async workCategory(actorId: string, workspaceId: string, startMs: number, projectId: string, taskId: string | null) {
      if (!uuid.test(actorId) || !uuid.test(workspaceId) || !Number.isSafeInteger(startMs)) return;
      const at = new Date(startMs);
      if (Number.isNaN(at.valueOf())) return;
      const [workspace] = await db.select({ id: workspaces.id }).from(workspaces).where(scope(actorId, workspaceId));
      if (workspace) return resolveWorkCategory(await recordsAt(db, workspace.id, at), startMs, projectId, taskId);
    },

    async save(actorId: string, workspaceId: string, key: string, input: unknown): Promise<CatalogMutationResponse> {
      if (!uuid.test(actorId) || !uuid.test(workspaceId)) return error("not_found", "Workspace not found");
      if (!uuid.test(key) || !input || typeof input !== "object" || Array.isArray(input)) {
        return error("validation", "Invalid catalog request");
      }
      const body = input as Record<string, unknown>;
      const { id: rawId, expectedVersion } = body;
      const fields = parseFields(body);
      if (!fields || typeof rawId !== "string" || !uuid.test(rawId) || typeof expectedVersion !== "number"
        || !Number.isInteger(expectedVersion) || expectedVersion < 0 || expectedVersion >= 2_147_483_647) {
        return error("validation", "Check the name, relationships and rate.");
      }
      const id = rawId.toLowerCase();
      if ((fields.kind === "workspace_rate") !== (id === workspaceId.toLowerCase())) {
        return error("validation", "Invalid catalog record ID");
      }
      const fingerprint = JSON.stringify([id, expectedVersion, fields]);
      return db.transaction(async tx => {
        // Serialize catalog writes and validation against parent records within each workspace.
        const [workspace] = await tx.select({ id: workspaces.id }).from(workspaces).where(scope(actorId, workspaceId)).for("update");
        if (!workspace) return error("not_found", "Workspace not found");
        const [replay] = await tx.select().from(catalogMutations)
          .where(and(eq(catalogMutations.workspaceId, workspace.id), eq(catalogMutations.key, key)));
        if (replay && replay.fingerprint !== fingerprint) return error("idempotency_conflict", "This request key has already been used");
        const records = await recordsAt(tx, workspace.id);
        if (replay) return { record: replay.record, records };

        const current = records.find(record => record.id === id);
        if ((current?.version ?? 0) !== expectedVersion) return error("stale_version", "This item changed. Reload the list and review your changes.");
        if ((current && current.kind !== fields.kind) || (!current && "archived" in fields && fields.archived)
          || !validRelationship(fields, current, records)) {
          return error("validation", "Choose a valid client or project in this workspace.");
        }

        const version = expectedVersion + 1;
        const [saved] = await tx.insert(catalogRevisions).values({
          workspaceId: workspace.id, id, version, fields,
          effectiveAt: sql`greatest(date_trunc('milliseconds', clock_timestamp()), ${current?.effectiveAt ?? "1970-01-01T00:00:00.000Z"}::timestamptz)`,
        }).returning();
        const record = { id, version, effectiveAt: saved.effectiveAt.toISOString(), ...fields };
        await tx.insert(catalogMutations).values({ workspaceId: workspace.id, key, fingerprint, record });
        return { record, records: [...records.filter(candidate => candidate.id !== id), record] };
      });
    },
  };
}
