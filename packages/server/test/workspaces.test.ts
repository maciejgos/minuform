import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { inArray } from "drizzle-orm";
import { connectDatabase } from "../src/database.ts";
import { users, workspaces } from "../src/schema.ts";
import { workspaceService } from "../src/workspaces.ts";

test("workspace isolation, concurrent versions and replay through PostgreSQL", async () => {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "Set DATABASE_URL to a migrated test database");
  const { db, close } = connectDatabase(connectionString);
  const ownerId = randomUUID();
  const otherId = randomUUID();
  const workspaceId = randomUUID();
  const service = workspaceService(db);
  try {
    await db.insert(users).values([{ id: ownerId }, { id: otherId }]);
    await db.insert(workspaces).values({ id: workspaceId, ownerId });
    const first = { idempotencyKey: randomUUID(), expectedVersion: 1, timeZone: "Europe/Warsaw" };
    const second = { idempotencyKey: randomUUID(), expectedVersion: 1, timeZone: "Asia/Tokyo" };
    assert.equal(await service.get(otherId, workspaceId), undefined);
    assert.deepEqual(await service.update(otherId, workspaceId, first), {
      error: { code: "not_found", message: "Workspace not found" },
    });
    const [a, b] = await Promise.all([
      service.update(ownerId, workspaceId, first), service.update(ownerId, workspaceId, second),
    ]);
    const [accepted, refused, input] = "workspace" in a ? ([a, b, first] as const) : ([b, a, second] as const);
    assert.ok("workspace" in accepted);
    assert.equal(accepted.workspace.version, 2);
    assert.deepEqual(refused, { error: { code: "stale_version", message: "Workspace has changed", current: accepted.workspace } });
    assert.deepEqual(await service.update(ownerId, workspaceId, input), accepted);
    assert.deepEqual(await service.update(ownerId, workspaceId, { ...input, timeZone: "UTC" }), {
      error: { code: "idempotency_conflict", message: "Key already used for another request" },
    });
    assert.deepEqual(await service.get(ownerId, workspaceId), accepted.workspace);
  } finally {
    try {
      await db.delete(workspaces).where(inArray(workspaces.id, [workspaceId]));
      await db.delete(users).where(inArray(users.id, [ownerId, otherId]));
    } finally {
      await close();
    }
  }
});
