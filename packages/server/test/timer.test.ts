import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { inArray } from "drizzle-orm";
import type { TimerCommand, TimerResult, TimerSelection } from "@minuform/contracts";
import { randomSecret } from "../src/auth.ts";
import { catalogService } from "../src/catalog.ts";
import { connectDatabase } from "../src/database.ts";
import { sessions, users, workspaces } from "../src/schema.ts";
import { timerService } from "../src/timer.ts";

function success(result: TimerResult) {
  assert.ok(!("error" in result), JSON.stringify(result));
  return result;
}

function code(result: TimerResult) {
  assert.ok("error" in result, JSON.stringify(result));
  return result.error.code;
}

test("online slot, archive eligibility, atomic switching, recovery and replay", async () => {
  assert.ok(process.env.DATABASE_URL);
  const { db, close } = connectDatabase(process.env.DATABASE_URL);
  const owner = randomUUID();
  const outsider = randomUUID();
  const workspace = randomUUID();
  let now = Date.now();
  const service = timerService(db, () => now);
  const catalog = catalogService(db);
  const selection = (projectId = randomUUID()): TimerSelection => ({ projectId, taskId: null, description: "" });
  const first = selection();
  const second = selection();
  const archive = (projectId: string, archived: boolean, expectedVersion = 0) => catalog.save(
    owner, workspace, randomUUID(), { id: projectId, expectedVersion, kind: "project", name: projectId,
      clientId: null, rate: null, archived, description: "", billable: false },
  );
  const execute = (command: TimerCommand, key = randomUUID()) => service.execute(owner, workspace, key, command);
  try {
    await db.insert(users).values([{ id: owner }, { id: outsider }]);
    await db.insert(workspaces).values({ id: workspace, ownerId: owner });
    assert.ok("record" in await archive(first.projectId, false));
    assert.ok("record" in await archive(second.projectId, false));
    assert.equal(code(await service.execute(outsider, workspace, randomUUID(), { action: "start", ...first })), "not_found");
    assert.equal(code(await service.read(outsider, workspace)), "not_found");

    const starts = await Promise.all([execute({ action: "start", ...first }), execute({ action: "start", ...first })]);
    const winner = starts.find((result): result is ReturnType<typeof success> => !("error" in result));
    const loser = starts.find(result => "error" in result);
    assert.ok(winner?.active && loser);
    assert.equal(code(loser), "active_timer");
    const version = { sessionId: winner.active.id, expectedVersion: 1 };

    now += 1_000;
    const paused = success(await execute({ action: "pause", ...version }));
    assert.equal(paused.elapsedMs, 1_000);
    assert.equal(code(await execute({ action: "resume", ...version })), "stale_version");
    assert.equal(code(await execute({ action: "start", ...second })), "active_timer");
    now += 3_000;
    assert.equal(success(await service.read(owner, workspace)).elapsedMs, 1_000);
    success(await execute({ action: "resume", ...version, expectedVersion: 2 }));
    now += 1_000;
    assert.ok("record" in await archive(first.projectId, true, 1));
    const switchTarget = { action: "switch", ...version, expectedVersion: 3 } as const;
    assert.equal(code(await execute({ ...switchTarget, ...first })), "validation");
    assert.equal(success(await service.read(owner, workspace)).active?.id, version.sessionId);

    const switchKey = randomUUID();
    const switched = success(await execute({ ...switchTarget, ...second }, switchKey));
    assert.equal(switched.entry?.durationMs, 2_000);
    assert.equal(switched.entry?.segments.length, 2);
    assert.equal(switched.active?.category.projectId, second.projectId);
    assert.deepEqual(await execute({ ...switchTarget, ...second }, switchKey), switched);
    assert.equal(code(await execute({ ...switchTarget, ...first }, switchKey)), "idempotency_conflict");
    assert.deepEqual(success(await execute({ action: "stop", ...version })).entry, switched.entry);

    const next = switched.active;
    assert.ok(next?.journal.openSinceMs);
    const stop = { action: "stop", sessionId: next.id, expectedVersion: 1 } as const;
    const startedAt = next.journal.openSinceMs;
    now -= 500;
    assert.deepEqual(success(await service.read(owner, workspace)).recovery, { minimumEndMs: startedAt });
    assert.equal(code(await execute(stop)), "clock_recovery");
    const stopKey = randomUUID();
    const recovered = success(await execute({ ...stop, recoveryEndMs: startedAt + 1_000 }, stopKey));
    assert.equal(recovered.entry?.durationMs, 1_000);
    assert.deepEqual(await execute({ ...stop, recoveryEndMs: startedAt + 1_000 }, stopKey), recovered);
    assert.deepEqual(success(await execute(stop)).entry, recovered.entry);
    const window = { startMs: startedAt - 1, endMs: startedAt + 500 };
    const today = await service.readDay(owner, workspace, window);
    assert.ok(!("error" in today));
    assert.deepEqual(today.entries.map(entry => entry.id).sort(), [switched.entry!.id, recovered.entry!.id].sort());
    assert.deepEqual(today.recentProjectIds, [second.projectId, first.projectId]);
    const following = await service.readDay(owner, workspace, {
      startMs: startedAt + 1_000, endMs: startedAt + 2_000,
    });
    assert.ok(!("error" in following));
    assert.deepEqual(following.entries, []);
    assert.deepEqual(following.recentProjectIds, today.recentProjectIds);
    assert.equal(code(await service.readDay(outsider, workspace, window)), "not_found");
    assert.equal(code(await service.readDay(owner, workspace, { ...window, endMs: window.startMs })), "validation");

    assert.equal(code(await execute({ action: "start", ...second })), "overlap");
    now = startedAt + 1_000;
    const quickStart = success(await execute({ action: "start", ...second })).active;
    assert.ok(quickStart);
    const quickStop = success(await execute({ action: "stop", sessionId: quickStart.id, expectedVersion: 1 }));
    assert.equal(quickStop.entry?.durationMs, 0);
    const startsAtBoundary = await service.readDay(owner, workspace, { startMs: now, endMs: now + 1_000 });
    assert.ok(!("error" in startsAtBoundary));
    assert.deepEqual(startsAtBoundary.entries, [quickStop.entry]);
    const month = await service.readDay(owner, workspace, { startMs: startedAt - 1, endMs: startedAt + 31 * 86_400_000 });
    assert.ok(!("error" in month));
    assert.deepEqual(month.entries.map(entry => entry.id).sort(),
      [quickStop.entry!.id, switched.entry!.id, recovered.entry!.id].sort());
  } finally {
    await db.delete(workspaces).where(inArray(workspaces.ownerId, [owner, outsider]));
    await db.delete(users).where(inArray(users.id, [owner, outsider]));
    await close();
  }
});

test("timer HTTP commands authenticate accounts and enforce web origin", { skip: !process.env.TIMER_TEST_ORIGIN }, async () => {
  assert.ok(process.env.DATABASE_URL);
  const { db, close } = connectDatabase(process.env.DATABASE_URL);
  const origin = process.env.TIMER_TEST_ORIGIN;
  const owner = randomUUID();
  const workspace = randomUUID();
  const projectId = randomUUID();
  const token = randomSecret();
  const expiration = new Date(Date.now() + 300_000);
  const url = `${origin}/api/v1/workspaces/${workspace}/timer`;
  const cookie = `__Host-minuform-session=${token}`;
  const selection = { projectId, taskId: null, description: "" };

  const post = (action: string, body: object, headers: Record<string, string>, key = randomUUID()) =>
    fetch(`${url}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": key, ...headers },
      body: JSON.stringify(body),
    });

  try {
    await db.insert(users).values({ id: owner });
    await db.insert(workspaces).values({ id: workspace, ownerId: owner });
    await db.insert(sessions).values({ id: randomUUID(), userId: owner, kind: "web",
      accessHash: createHash("sha256").update(token).digest("base64url"), expiresAt: expiration, accessExpiresAt: expiration });
    const project = await catalogService(db).save(owner, workspace, randomUUID(), {
      id: projectId, expectedVersion: 0, kind: "project", name: "HTTP timer", archived: false,
      description: "", clientId: null, rate: null, billable: false,
    });
    assert.ok("record" in project);
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url.replace(workspace, randomUUID()), { headers: { cookie } })).status, 404);
    assert.equal((await post("start", selection, { cookie, origin: "https://example.com" })).status, 403);
    const authenticated = { cookie, origin: origin! };
    const begun = await post("start", selection, authenticated);
    assert.equal(begun.status, 200);
    const started = success(await begun.json());
    assert.ok(started.active);
    const target = { sessionId: started.active.id, expectedVersion: 1 };
    const paused = success(await (await post("pause", target, authenticated)).json());
    assert.equal(paused.active?.journal.openSinceMs, null);
    const resumed = success(await (await post("resume", { ...target, expectedVersion: 2 }, authenticated)).json());
    assert.equal(resumed.active?.version, 3);
    const switched = success(await (await post("switch", { ...target, expectedVersion: 3, ...selection }, authenticated)).json());
    assert.equal(switched.entry?.sessionId, target.sessionId);
    assert.ok(switched.active);
    const stop = { sessionId: switched.active.id, expectedVersion: 1 };
    const key = randomUUID();
    const completed = success(await (await post("stop", stop, authenticated, key)).json());
    assert.equal(completed.entry?.sessionId, switched.active.id);
    assert.deepEqual(await (await post("stop", stop, authenticated, key)).json(), completed);
  } finally {
    await db.delete(workspaces).where(inArray(workspaces.ownerId, [owner]));
    await db.delete(users).where(inArray(users.id, [owner]));
    await close();
  }
});
