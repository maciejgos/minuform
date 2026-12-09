import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { eq, inArray, sql } from "drizzle-orm";
import type { SyncMutation, SyncPage, SyncSnapshot, TimerDayResult, TimerResult } from "@minuform/contracts";
import { randomSecret } from "../src/auth.ts";
import { catalogService } from "../src/catalog.ts";
import { connectDatabase } from "../src/database.ts";
import { sessions, syncHeads, timerEntries, users, workspaces } from "../src/schema.ts";

test("Mac journal replay, web readback, pagination and cursor recovery over HTTP", { skip: !process.env.TIMER_TEST_ORIGIN }, async () => {
  assert.ok(process.env.DATABASE_URL);
  const { db, close } = connectDatabase(process.env.DATABASE_URL);
  const owner = randomUUID();
  const outsider = randomUUID();
  const workspace = randomUUID();
  const otherWorkspace = randomUUID();
  const projectId = randomUUID();
  const sessionId = randomUUID();
  const entryId = randomUUID();
  const origin = process.env.TIMER_TEST_ORIGIN;
  const base = `${origin}/api/v1/workspaces/${workspace}`;
  const token = randomSecret();
  const otherToken = randomSecret();
  const webToken = randomSecret();
  const desktop = { authorization: `Bearer ${token}` };
  const cookie = `__Host-minuform-session=${webToken}`;
  const expiration = new Date(Date.now() + 300_000);
  const hash = (secret: string) => createHash("sha256").update(secret).digest("base64url");
  const selection = { projectId, taskId: null, description: "Offline work" };
  const pull = async (position: string) => fetch(`${base}/sync/pull?cursor=${encodeURIComponent(position)}`, { headers: desktop });
  const bootstrap = async (): Promise<SyncSnapshot> => {
    const response = await fetch(`${base}/sync/bootstrap`, { headers: desktop });
    assert.equal(response.status, 200);
    return response.json();
  };
  const post = (body: SyncMutation, headers: Record<string, string> = desktop) =>
    fetch(`${base}/sync/push`, { method: "POST",
      headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const push = async (body: SyncMutation): Promise<TimerResult> => {
    const response = await post(body);
    assert.equal(response.status, 200);
    return response.json();
  };

  try {
    await db.insert(users).values([{ id: owner }, { id: outsider }]);
    await db.insert(workspaces).values([{ id: workspace, ownerId: owner }, { id: otherWorkspace, ownerId: outsider }]);
    await db.insert(sessions).values([
      { userId: owner, kind: "desktop" as const, accessHash: hash(token) },
      { userId: outsider, kind: "desktop" as const, accessHash: hash(otherToken) },
      { userId: owner, kind: "web" as const, accessHash: hash(webToken) },
    ].map(account => ({ ...account, id: randomUUID(), expiresAt: expiration, accessExpiresAt: expiration })));
    assert.ok("record" in await catalogService(db).save(owner, workspace, randomUUID(), {
      id: projectId, expectedVersion: 0, kind: "project", name: "Sync", archived: false,
      description: "", clientId: null, rate: null, billable: false,
    }));

    assert.equal((await fetch(`${base}/sync/bootstrap`)).status, 401);
    for (const action of ["bootstrap", "pull", "push"]) {
      assert.equal((await fetch(`${base}/sync/${action}`, {
        method: action === "push" ? "POST" : "GET",
        headers: { authorization: `Bearer ${otherToken}` },
      })).status, 404);
    }
    const before = await bootstrap();
    assert.deepEqual(before.entries, []);
    const now = Date.now();
    const start: SyncMutation = { key: randomUUID(), sessionId, occurredAtMs: now,
      command: { action: "start", ...selection } };
    assert.equal((await post(start, { cookie, origin: "https://example.com" })).status, 403);
    const staleRate: SyncMutation = { ...start, key: randomUUID(), expectedRate: { hourlyMinor: 15_000, currency: "PLN" } };
    const rateConflict = await push(staleRate);
    assert.ok("error" in rateConflict && rateConflict.error.code === "stale_version");
    assert.deepEqual(await push(staleRate), rateConflict);
    assert.equal((await bootstrap()).active, null);

    const staleManualRate: SyncMutation = {
      key: randomUUID(), entryId: randomUUID(), occurredAtMs: now + 1, expectedRate: staleRate.expectedRate,
      command: { action: "add_entry", ...selection, startMs: now, endMs: now + 1, billable: true },
    };
    const manualConflict = await push(staleManualRate);
    assert.ok("error" in manualConflict && manualConflict.error.code === "stale_version");
    assert.deepEqual((await bootstrap()).entries, []);

    const started = await push({ ...start, expectedRate: null });
    assert.ok("active" in started && started.active?.id === sessionId);
    const pauseAt = now + 100;
    const pause = { ...start, occurredAtMs: pauseAt, key: randomUUID(), sessionId: undefined,
      command: { action: "pause", sessionId, expectedVersion: 1 } } satisfies SyncMutation;
    const paused = await push(pause);
    assert.ok("active" in paused && paused.elapsedMs === 100);
    const losingStart = { ...start, key: randomUUID(), sessionId: randomUUID() };
    const rejected = await push(losingStart);
    assert.ok("error" in rejected && rejected.error.code === "active_timer");

    const resumed = await push({ ...pause, key: randomUUID(), occurredAtMs: now + 300,
      command: { action: "resume", sessionId, expectedVersion: 2 } });
    assert.ok("active" in resumed && resumed.active?.version === 3);
    const stop: SyncMutation = { key: randomUUID(), entryId, occurredAtMs: now + 700,
      command: { action: "stop", sessionId, expectedVersion: 3 } };
    const committed = await post(stop);
    assert.equal(committed.status, 200);
    await committed.body?.cancel();
    const stopped = await push(stop);
    assert.ok("entry" in stopped && stopped.entry?.durationMs === 500);
    assert.equal(stopped.entry.id, entryId);
    assert.deepEqual(await push(start), started);
    assert.deepEqual(await push(losingStart), rejected);
    const staleStop = await push({ ...stop, key: randomUUID(), entryId: randomUUID() });
    assert.ok("error" in staleStop && staleStop.error.code === "stale_version");

    const readback: TimerDayResult = await (await fetch(`${base}/timer?startMs=${now}&endMs=${now + 1_000}`, {
      headers: { cookie },
    })).json();
    assert.ok("entries" in readback);
    assert.deepEqual(readback.entries, [stopped.entry]);
    const changes: SyncPage = await (await pull(before.cursor)).json();
    assert.deepEqual(changes.changes.map(change => change.kind), ["active", "active", "active", "entry", "active"]);
    assert.equal(changes.hasMore, false);

    const otherCursor = await fetch(`${base.replace(workspace, otherWorkspace)}/sync/pull?cursor=${before.cursor}`, {
      headers: { authorization: `Bearer ${otherToken}` },
    });
    assert.equal(otherCursor.status, 409);

    // Advance the change journal beyond one page using actual committed writes.
    await db.transaction(async tx => {
      for (let i = 0; i < 101; i++) {
        await tx.update(timerEntries).set({ entry: sql`${timerEntries.entry}` }).where(eq(timerEntries.id, entryId));
      }
    });
    const firstPage: SyncPage = await (await pull(changes.cursor)).json();
    assert.equal(firstPage.changes.length, 100);
    assert.equal(firstPage.hasMore, true);
    const lastPage: SyncPage = await (await pull(firstPage.cursor)).json();
    assert.equal(lastPage.changes.length, 1);
    assert.equal(lastPage.hasMore, false);

    const deletion = await fetch(`${base}/entries/${entryId}`, {
      method: "DELETE", headers: { cookie, origin: origin!, "idempotency-key": randomUUID(), "content-type": "application/json" },
      body: JSON.stringify({ expectedVersion: 1 }),
    });
    assert.equal(deletion.status, 200);
    const page: SyncPage = await (await pull(lastPage.cursor)).json();
    assert.equal(page.changes.length, 1);
    assert.ok(page.changes[0]?.kind === "entry" && page.changes[0].entry.deleted);
    assert.deepEqual((await bootstrap()).entries, []);
    // Simulate that the retention window has moved past the saved cursor.
    await db.update(syncHeads).set({ revision: sql`${syncHeads.revision} + 10001` }).where(eq(syncHeads.workspaceId, workspace));
    assert.equal((await pull(page.cursor)).status, 409);
    const fresh = await bootstrap();
    assert.deepEqual(fresh.entries, []);
    const empty: SyncPage = await (await pull(fresh.cursor)).json();
    assert.deepEqual(empty.changes, []);
    assert.equal(empty.hasMore, false);

    const raceAt = Date.now();
    const macStart = { ...start, occurredAtMs: raceAt, sessionId: randomUUID(), key: randomUUID() };
    const [mac, webResponse] = await Promise.all([
      push(macStart),
      fetch(`${base}/timer/start`, {
        method: "POST",
        headers: { cookie, origin: origin!, "idempotency-key": randomUUID(), "content-type": "application/json" },
        body: JSON.stringify(selection),
      }),
    ]);
    const web: TimerResult = await webResponse.json();
    assert.equal(Number("active" in mac) + Number("active" in web), 1);
    const winner = "active" in mac ? mac.active : "active" in web ? web.active : null;
    const loser = "error" in mac ? mac : web;
    assert.ok(winner?.journal.openSinceMs !== null && winner?.journal.openSinceMs !== undefined);
    assert.ok("error" in loser && loser.error.code === "active_timer");
    const open = winner.journal.openSinceMs;
    const saveInterval = (startMs: number, endMs: number) => push({
      key: randomUUID(), entryId: randomUUID(), occurredAtMs: Math.max(Date.now(), endMs),
      command: { action: "add_entry", ...selection, startMs, endMs, billable: false },
    });
    const overlap = await saveInterval(open, open + 200);
    assert.ok("error" in overlap && overlap.error.code === "overlap");
    assert.ok("entry" in await saveInterval(now - 1, now), "an unrelated interval still syncs");
    const winningEntry = await push({
      key: randomUUID(), entryId: randomUUID(), occurredAtMs: open + 300,
      command: { action: "stop", sessionId: winner.id, expectedVersion: winner.version },
    });
    assert.ok("entry" in winningEntry && winningEntry.entry);
    const recovered = await saveInterval(open + 300, open + 400);
    assert.ok("entry" in recovered && recovered.entry?.durationMs === 100);

    const edited = await push({ key: randomUUID(), occurredAtMs: open + 400, command: {
      action: "edit_entry", ...selection, description: "Server edit", entryId: winningEntry.entry.id,
      expectedVersion: 1, startMs: open, endMs: open + 300, billable: false,
    } });
    assert.ok("entry" in edited && edited.entry?.version === 2);
    const remove = (expectedVersion: number) => push({ key: randomUUID(), occurredAtMs: open + 400, command: {
      action: "delete_entry", entryId: winningEntry.entry!.id, expectedVersion,
    } });
    const staleDelete = await remove(1);
    assert.ok("error" in staleDelete && staleDelete.error.code === "stale_version");
    assert.deepEqual(staleDelete.error.current, edited.entry);
    const removed = await remove(2);
    assert.ok("entry" in removed && removed.entry?.deleted);
    const staleEdit = await push({ key: randomUUID(), occurredAtMs: open + 400, command: {
      action: "edit_entry", ...selection, entryId: winningEntry.entry.id,
      expectedVersion: 2, startMs: open, endMs: open + 300, billable: false,
    } });
    assert.ok("error" in staleEdit && staleEdit.error.code === "not_found");
    assert.deepEqual(staleEdit.error.current, removed.entry);

  } finally {
    await db.delete(workspaces).where(inArray(workspaces.id, [workspace, otherWorkspace]));
    await db.delete(users).where(inArray(users.id, [owner, outsider]));
    await close();
  }
});
