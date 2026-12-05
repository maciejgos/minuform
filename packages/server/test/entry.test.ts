import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { eq } from "drizzle-orm";
import type { EntryCommand, TimerCommand, TimerResult } from "@minuform/contracts";
import { connectDatabase } from "../src/database.ts";
import { catalogRevisions, timerEntries, users, workspaces } from "../src/schema.ts";
import { timerService } from "../src/timer.ts";

function success(result: TimerResult) {
  assert.ok(!("error" in result), JSON.stringify(result));
  return result;
}

function failure(result: TimerResult) {
  assert.ok("error" in result);
  return result.error;
}

test("entry mutations preserve pauses, check historical catalog and active work, and serialize edit/delete", async () => {
  assert.ok(process.env.DATABASE_URL);
  const { db, close } = connectDatabase(process.env.DATABASE_URL);
  const userId = randomUUID(), workspaceId = randomUUID(), projectId = randomUUID();
  const base = Date.UTC(2026, 0, 5, 9);
  let now = base;
  const service = timerService(db, () => now);
  const send = (command: EntryCommand | TimerCommand, key = randomUUID()) => service.execute(userId, workspaceId, key, command);
  const selection = { projectId, taskId: null, description: "Design" };
  const details = { ...selection, billable: true };
  const fields = { kind: "project", name: "Design", clientId: null, description: "", billable: true,
    rate: { hourlyMinor: 12500, currency: "USD" }, archived: false } as const;

  try {
    await db.insert(users).values({ id: userId });
    await db.insert(workspaces).values({ id: workspaceId, ownerId: userId });
    await db.insert(catalogRevisions).values({ id: projectId, workspaceId, version: 1, fields, effectiveAt: new Date(base - 1000) });

    const fallback = { hourlyMinor: 15_000, currency: "PLN" };
    await db.insert(catalogRevisions).values({ id: workspaceId, workspaceId, version: 1,
      fields: { kind: "workspace_rate", rate: fallback }, effectiveAt: new Date(base - 1000) });

    const active = success(await send({ action: "start", ...selection })).active!;
    now += 1_800_000;
    success(await send({ action: "pause", sessionId: active.id, expectedVersion: 1 }));
    await db.insert(catalogRevisions).values({ id: projectId, workspaceId, version: 2,
      fields: { ...fields, rate: null }, effectiveAt: new Date(now) });
    now += 600_000;
    const manual = { action: "add_entry", ...details, startMs: base + 1_800_000, endMs: now } as const;
    assert.equal(failure(await send({ ...manual, endMs: now + 60_000 })).message, "End can’t be in the future.");
    const key = randomUUID();
    const added = success(await send(manual, key)).entry!;
    assert.equal(added.durationMs, 600_000);
    assert.deepEqual(added.category.rate, fallback);
    assert.deepEqual(success(await send(manual, key)).entry, added);
    assert.equal(failure(await send(manual)).code, "overlap");
    assert.equal(failure(await service.execute(randomUUID(), workspaceId, randomUUID(), manual)).code, "not_found");

    success(await send({ action: "resume", sessionId: active.id, expectedVersion: 2 }));
    now += 1_200_000;
    assert.equal(failure(await send({ ...manual, startMs: now - 60_000, endMs: now })).code, "overlap");
    const stopped = success(await send({ action: "stop", sessionId: active.id, expectedVersion: 3 })).entry!;
    assert.deepEqual(stopped.category.rate, fields.rate);

    success(await send({ action: "start", ...selection }));
    const archiveAt = now + 60_000;
    await db.insert(catalogRevisions).values({ id: projectId, workspaceId, version: 3,
      fields: { ...fields, archived: true }, effectiveAt: new Date(archiveAt) });
    now = archiveAt + 60_000;

    const correction = { action: "edit_entry", ...details, entryId: stopped.id, expectedVersion: stopped.version,
      startMs: base, endMs: base + 3_300_000 } as const;
    const corrected = success(await send(correction));
    assert.equal(corrected.entry?.durationMs, 2_700_000);
    assert.equal(corrected.active?.journal.openSinceMs, base + 3_600_000);
    assert.deepEqual(corrected.entry?.category.rate, fields.rate);
    assert.equal(failure(await send({ ...correction, endMs: base + 2_000_000, expectedVersion: 2 })).code, "validation");
    assert.equal(failure(await send(correction)).current?.version, 2);

    const otherProject = randomUUID();
    await db.insert(catalogRevisions).values({ id: otherProject, workspaceId, version: 1,
      fields: { ...fields, rate: { hourlyMinor: 25000, currency: "EUR" } }, effectiveAt: new Date(base - 1000) });
    const reassigned = success(await send({ ...correction, projectId: otherProject, expectedVersion: 2 })).entry!;
    assert.equal(reassigned.category.projectId, otherProject);
    assert.deepEqual(reassigned.category.rate, fields.rate);

    const reprice = { ...correction, projectId: otherProject, expectedVersion: reassigned.version,
      reprice: { hourlyMinor: 25_000, currency: "EUR" } } as const;
    assert.equal(failure(await send({ ...reprice, reprice: null })).code, "validation");
    const repriceKey = randomUUID();
    const repriced = success(await send(reprice, repriceKey)).entry!;
    assert.deepEqual(repriced.category.rate, reprice.reprice);
    assert.deepEqual(success(await send(reprice, repriceKey)).entry, repriced);

    const remove = { action: "delete_entry", entryId: added.id, expectedVersion: added.version } as const;
    const deletionKey = randomUUID();
    const deleted = success(await send(remove, deletionKey)).entry!;
    assert.equal(deleted.deleted, true);
    assert.deepEqual(success(await send(remove, deletionKey)).entry, deleted);
    const backdated = success(await send(manual)).entry!;
    assert.equal(backdated.durationMs, added.durationMs);
    assert.deepEqual(backdated.category.rate, fallback);

    await db.update(timerEntries).set({ entry: { ...backdated, finalized: true } }).where(eq(timerEntries.id, backdated.id));
    assert.equal(failure(await send({ ...remove, entryId: backdated.id })).code, "finalized");
    assert.equal(failure(await send({ ...reprice, entryId: backdated.id, expectedVersion: backdated.version })).code, "finalized");
    const day = await service.readDay(userId, workspaceId, { startMs: base, endMs: now });
    assert.ok(!("error" in day));
    assert.deepEqual(day.entries.map(entry => entry.id).sort(), [backdated.id, stopped.id].sort());
  } finally {
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db.delete(users).where(eq(users.id, userId));
    await close();
  }
});
