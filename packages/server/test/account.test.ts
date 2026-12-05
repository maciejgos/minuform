import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { eq } from "drizzle-orm";
import { accountService } from "../src/account.ts";
import { authService, randomSecret } from "../src/auth.ts";
import { catalogService } from "../src/catalog.ts";
import { connectDatabase } from "../src/database.ts";
import { users, workspaces } from "../src/schema.ts";
import { timerService } from "../src/timer.ts";

test("account settings scope sessions and exports, and delete an idle workspace atomically", async () => {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "Set DATABASE_URL to a migrated test database");
  const { db, close } = connectDatabase(connectionString);
  const auth = authService(db);
  const service = accountService(db);
  const provisioned: { userId: string; workspaceId: string }[] = [];
  const issuer = "https://accounts.google.com";
  const subject = randomUUID();

  async function webAccount(subject: string) {
    const { secret } = await auth.complete(issuer, subject, null);
    const account = await auth.authenticatedSession(secret, "web");
    assert.ok(account);
    provisioned.push(account);
    return { secret, account };
  }

  try {
    const { account, secret } = await webAccount(subject);
    const other = await webAccount(randomUUID());
    const verifier = randomSecret();
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const grant = await auth.complete(issuer, subject, challenge);
    const desktop = await auth.exchange(grant.secret, verifier);
    assert.ok(desktop);
    const desktopSession = await auth.authenticatedSession(desktop.accessToken, "desktop");
    assert.ok(desktopSession);
    assert.equal((await service.settings(account)).sessions.length, 2);
    await service.revoke(other.account.userId, desktopSession.sessionId);
    assert.ok(await auth.current(desktop.accessToken, "desktop"));
    await service.revoke(account.userId, desktopSession.sessionId);
    assert.equal(await auth.current(desktop.accessToken, "desktop"), undefined);
    assert.deepEqual(await auth.refresh(desktop.refreshToken, randomSecret()), { status: "revoked" });
    assert.equal(await service.remove(desktopSession), "unauthenticated");

    const projectId = randomUUID();
    const result = await catalogService(db).save(account.userId, account.workspaceId, randomUUID(), {
      firstProject: true, id: projectId, name: "Settings test", clientId: null, newClient: null, rate: null,
    });
    assert.ok("record" in result);
    const timer = timerService(db);
    const started = await timer.execute(account.userId, account.workspaceId, randomUUID(), {
      action: "start", projectId, taskId: null, description: "Account test",
    });
    assert.ok("active" in started && started.active);
    assert.equal(await service.remove(account), "active_timer");
    const stopped = await timer.execute(account.userId, account.workspaceId, randomUUID(), {
      action: "stop", sessionId: started.active.id, expectedVersion: started.active.version,
    });
    assert.ok("entry" in stopped && stopped.entry);
    const exported = await service.export(account);
    assert.equal(exported?.entries[0]?.id, stopped.entry.id);
    assert.equal(await service.export({ ...other.account, workspaceId: account.workspaceId }), undefined);

    assert.equal(await service.remove(account), "deleted");
    assert.equal(await auth.current(secret, "web"), undefined);
    assert.equal(await service.export(account), undefined);
    assert.ok(await auth.current(other.secret, "web"));
    const replacement = await webAccount(subject);
    assert.notEqual(replacement.account.workspaceId, account.workspaceId);
  } finally {
    try {
      for (const account of provisioned) {
        await db.delete(workspaces).where(eq(workspaces.id, account.workspaceId));
        await db.delete(users).where(eq(users.id, account.userId));
      }
    } finally {
      await close();
    }
  }
});
