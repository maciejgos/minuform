import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { setTimeout } from "node:timers/promises";
import { inArray } from "drizzle-orm";
import type { CatalogFields } from "@minuform/contracts";
import { catalogService } from "../src/catalog.ts";
import { connectDatabase } from "../src/database.ts";
import { users, workspaces } from "../src/schema.ts";

test("catalog mutations scope parents, serialize edits, and replay committed writes", async () => {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "Set DATABASE_URL to a migrated test database");
  const { db, close } = connectDatabase(connectionString);
  const owners = [randomUUID(), randomUUID()];
  const spaces = [randomUUID(), randomUUID()];
  const service = catalogService(db);
  const client: CatalogFields = { kind: "client", name: "Northstar", archived: false };
  const clientId = randomUUID();
  const projectId = randomUUID();
  const defaultRate = { hourlyMinor: 12500, currency: "USD" };
  const project: CatalogFields = { kind: "project", name: "Architecture", archived: false,
    clientId, description: "", billable: true, rate: null };
  const save = (id: string, fields: CatalogFields, expectedVersion = 0, key = randomUUID()) =>
    service.save(owners[0], spaces[0], key, { id, expectedVersion, ...fields });

  try {
    await db.insert(users).values(owners.map(id => ({ id })));
    await db.insert(workspaces).values(spaces.map((id, i) => ({ id, ownerId: owners[i] })));

    const key = randomUUID();
    const created = await save(clientId, client, 0, key);
    assert.ok("record" in created);
    assert.deepEqual(await save(clientId, client, 0, key), created);
    assert.match(JSON.stringify(await save(clientId, { ...client, name: "Changed" }, 0, key)), /idempotency_conflict/);
    assert.match(JSON.stringify(await service.list(owners[1], spaces[0])), /not_found/);
    assert.match(JSON.stringify(await service.save(owners[1], spaces[1], randomUUID(),
      { id: projectId, expectedVersion: 0, ...project })), /validation/);

    const rates = await save(spaces[0], { kind: "workspace_rate", rate: defaultRate });
    assert.ok("record" in rates);
    const initial = await save(projectId, project);
    assert.ok("record" in initial);
    const taskId = randomUUID();
    const task: CatalogFields = { kind: "task", name: "Discovery", projectId, archived: false };
    const taskResult = await save(taskId, task);
    assert.ok("record" in taskResult);
    const start = Date.parse(taskResult.record.effectiveAt);
    assert.deepEqual(await service.workCategory(owners[0], spaces[0], start, projectId, taskId),
      { projectId, taskId, clientId, rate: defaultRate, billable: true });

    const standalone = randomUUID();
    assert.ok("record" in await save(standalone, { ...project, clientId: null }));
    assert.match(JSON.stringify(await save(taskId, { ...task, projectId: standalone }, 1)), /validation/);
    const [left, right] = await Promise.all([
      save(projectId, { ...project, name: "Planning" }, 1),
      save(projectId, { ...project, name: "Design" }, 1),
    ]);
    assert.equal([left, right].filter(value => "record" in value).length, 1);
    assert.equal([left, right].filter(value => "error" in value && value.error.code === "stale_version").length, 1);

    const archived = await save(clientId, { ...client, archived: true }, 1);
    assert.ok("record" in archived);
    const archiveAt = Date.parse(archived.record.effectiveAt);
    assert.ok(start < archiveAt);
    assert.ok(await service.workCategory(owners[0], spaces[0], start, projectId, taskId));
    assert.equal(await service.workCategory(owners[0], spaces[0], archiveAt, projectId, null), undefined);

    await setTimeout(2);
    const restored = await save(clientId, client, 2);
    assert.ok("record" in restored);
    const restoreAt = Date.parse(restored.record.effectiveAt);
    assert.ok(await service.workCategory(owners[0], spaces[0], restoreAt, projectId, null));
    assert.equal(await service.workCategory(owners[0], spaces[0], archiveAt, projectId, null), undefined);
    const moved = await save(projectId, { ...project, clientId: null, billable: false, rate: { hourlyMinor: 0, currency: "JPY" } }, 2);
    assert.ok("record" in moved);
    const latest = await service.workCategory(owners[0], spaces[0], Date.parse(moved.record.effectiveAt), projectId, taskId);
    assert.deepEqual(latest, { projectId, taskId, clientId: null, billable: false, rate: { hourlyMinor: 0, currency: "JPY" } });
    assert.equal((await service.workCategory(owners[0], spaces[0], start, projectId, taskId))?.clientId, clientId);
    assert.equal(await service.workCategory(owners[0], spaces[0], start, standalone, taskId), undefined);
  } finally {
    try {
      await db.delete(workspaces).where(inArray(workspaces.id, spaces));
      await db.delete(users).where(inArray(users.id, owners));
    } finally {
      await close();
    }
  }
});

test("first-project setup serializes competing submissions and replays the winning save after archive", async () => {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "Set DATABASE_URL to a migrated test database");
  const { db, close } = connectDatabase(connectionString);
  const ownerId = randomUUID();
  const workspaceId = randomUUID();
  const service = catalogService(db);
  const submissions = ["Studio", "Consulting"].map(name => ({
    key: randomUUID(),
    body: { firstProject: true, id: randomUUID(), name, clientId: null,
      rate: { hourlyMinor: 12550, currency: "PLN" }, newClient: { id: randomUUID(), name } },
  }));
  const submit = ({ key, body }: (typeof submissions)[number]) => service.save(ownerId, workspaceId, key, body);

  try {
    await db.insert(users).values({ id: ownerId });
    await db.insert(workspaces).values({ id: workspaceId, ownerId });
    const invalid = await service.save(ownerId, workspaceId, randomUUID(), {
      ...submissions[0].body, rate: { hourlyMinor: -1, currency: "PLN" },
    });
    assert.ok("error" in invalid && invalid.error.code === "validation");
    assert.deepEqual(await service.list(ownerId, workspaceId), { records: [], revisions: [], timeZone: "UTC" });

    const results = await Promise.all(submissions.map(submit));
    const winner = results.findIndex(result => "record" in result);
    assert.ok(winner >= 0);
    const saved = results[winner];
    const rejected = results[1 - winner];
    assert.ok("record" in saved && saved.record.kind === "project");
    assert.ok("error" in rejected && rejected.error.code === "onboarding_complete");
    assert.equal(saved.records.length, 2);
    assert.equal(saved.record.clientId, submissions[winner].body.newClient.id);
    assert.deepEqual(saved.record.rate, { hourlyMinor: 12550, currency: "PLN" });

    const { effectiveAt: _, version, ...record } = saved.record;
    const archived = await service.save(ownerId, workspaceId, randomUUID(), { ...record, archived: true, expectedVersion: version });
    assert.ok("record" in archived);
    const replay = await submit(submissions[winner]);
    assert.ok("record" in replay);
    assert.deepEqual(replay.record, saved.record);
    assert.ok(replay.records.some(item => item.kind === "project" && item.archived));
    assert.deepEqual(await submit(submissions[1 - winner]), rejected);
  } finally {
    try {
      await db.delete(workspaces).where(inArray(workspaces.id, [workspaceId]));
      await db.delete(users).where(inArray(users.id, [ownerId]));
    } finally {
      await close();
    }
  }
});
