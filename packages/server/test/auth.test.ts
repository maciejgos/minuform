import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { eq, inArray } from "drizzle-orm";
import { authService, randomSecret } from "../src/auth.ts";
import { connectDatabase } from "../src/database.ts";
import { desktopCodes, identities, loginAttempts, sessions, users, workspaces } from "../src/schema.ts";

test("Google identity provisioning, desktop exchange, rotation, expiry and revocation in PostgreSQL", async () => {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "Set DATABASE_URL to a migrated test database");
  const { db, close } = connectDatabase(connectionString);
  const auth = authService(db);
  const issuer = "https://accounts.google.com";
  const subject = randomUUID();
  const otherSubject = randomUUID();
  const verifier = randomSecret();
  const challenge = createHash("sha256").update(verifier).digest("base64url");

  try {
    const attempt = await auth.begin(challenge);
    assert.equal(await auth.consumeAttempt(attempt.state, randomSecret()), undefined);
    assert.equal((await auth.consumeAttempt(attempt.state, attempt.browser))?.nonce, attempt.nonce);
    assert.equal(await auth.consumeAttempt(attempt.state, attempt.browser), undefined);

    const expiredAttempt = await auth.begin();
    await db.update(loginAttempts).set({ expiresAt: new Date(0) }).where(eq(loginAttempts.nonce, expiredAttempt.nonce));
    assert.equal(await auth.consumeAttempt(expiredAttempt.state, expiredAttempt.browser), undefined);

    const [web, desktop] = await Promise.all([
      auth.complete(issuer, subject, null),
      auth.complete(issuer, subject, challenge),
    ]);
    assert.equal(web.kind, "web");
    assert.equal(desktop.kind, "desktop");
    assert.equal(await auth.exchange(desktop.secret, randomSecret()), undefined);
    const exchanges = await Promise.all([
      auth.exchange(desktop.secret, verifier),
      auth.exchange(desktop.secret, verifier),
    ]);
    const credentials = exchanges.find(Boolean);
    assert.ok(credentials);
    assert.equal(exchanges.filter(Boolean).length, 1);

    const expectedAccount = { userId: credentials.userId, workspaceId: credentials.workspaceId };
    assert.deepEqual(await auth.current(web.secret, "web"), expectedAccount);
    assert.deepEqual(await auth.current(credentials.accessToken, "desktop"), expectedAccount);
    assert.equal(await auth.current(credentials.accessToken, "web"), undefined);
    assert.equal(await auth.current(web.secret, "desktop"), undefined);

    const other = await auth.complete(issuer, otherSubject, null);
    assert.notDeepEqual(await auth.current(other.secret, "web"), expectedAccount);
    const expiredCode = await auth.complete(issuer, subject, challenge);
    const expiredCodeHash = createHash("sha256").update(expiredCode.secret).digest("base64url");
    await db.update(desktopCodes).set({ expiresAt: new Date(0) }).where(eq(desktopCodes.hash, expiredCodeHash));
    assert.equal(await auth.exchange(expiredCode.secret, verifier), undefined);

    const operation = randomSecret();
    const [rotated, retry] = await Promise.all([
      auth.refresh(credentials.refreshToken, operation),
      auth.refresh(credentials.refreshToken, operation),
    ]);
    assert.deepEqual(retry, rotated);
    assert.equal(rotated.status, "active");
    assert.notEqual(rotated.refreshToken, credentials.refreshToken);
    assert.equal(await auth.current(credentials.accessToken, "desktop"), undefined);
    assert.deepEqual(await auth.current(rotated.accessToken, "desktop"), expectedAccount);
    assert.deepEqual(await auth.refresh(credentials.refreshToken, operation), rotated);
    const advanced = await auth.refresh(rotated.refreshToken, randomSecret());
    assert.equal(advanced.status, "active");
    assert.deepEqual(await auth.refresh(credentials.refreshToken, operation), { status: "expired" });
    assert.deepEqual(await auth.current(advanced.accessToken, "desktop"), expectedAccount);
    assert.deepEqual(await auth.refresh(credentials.refreshToken, randomSecret()), { status: "revoked" });
    assert.equal(await auth.current(rotated.accessToken, "desktop"), undefined);
    assert.deepEqual(await auth.refresh(rotated.refreshToken, randomSecret()), { status: "revoked" });
    assert.deepEqual(await auth.current(web.secret, "web"), expectedAccount);

    const replacementCode = await auth.complete(issuer, subject, challenge);
    const replacement = await auth.exchange(replacementCode.secret, verifier);
    assert.ok(replacement);
    await auth.revokeWeb(web.secret);
    assert.equal(await auth.current(web.secret, "web"), undefined);
    assert.deepEqual(await auth.current(replacement.accessToken, "desktop"), expectedAccount);
    await auth.revokeDesktop(replacement.refreshToken);
    assert.deepEqual(await auth.refresh(replacement.refreshToken, randomSecret()), { status: "revoked" });
    const expiryCode = await auth.complete(issuer, subject, challenge);
    const expirySession = await auth.exchange(expiryCode.secret, verifier);
    assert.ok(expirySession);
    await db.update(sessions).set({ expiresAt: new Date(0) }).where(eq(sessions.userId, credentials.userId));
    assert.deepEqual(await auth.refresh(expirySession.refreshToken, randomSecret()), { status: "expired" });
  } finally {
    try {
      const records = await db.select({ id: identities.userId }).from(identities)
        .where(inArray(identities.subject, [subject, otherSubject]));
      const ids = records.map(record => record.id);
      await db.delete(workspaces).where(inArray(workspaces.ownerId, ids));
      await db.delete(users).where(inArray(users.id, ids));
    } finally {
      await close();
    }
  }
});
