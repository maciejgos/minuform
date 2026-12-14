import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { randomSecret } from "../src/auth.ts";
import { googleProvider } from "../src/google.ts";

test("Google sign-in binds the authorization response and validates the Google identity", async t => {
  const origin = "http://localhost:3000";
  const callback = origin + "/api/v1/auth/google/callback";
  const issuer = "https://accounts.google.com";
  const clientId = "test.apps.googleusercontent.com";
  const clientSecret = "fixture-secret";
  const env = { NODE_ENV: "development", MINUFORM_PUBLIC_ORIGIN: origin, GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret };
  const provider = googleProvider(env);
  assert.throws(() => googleProvider({ ...env, NODE_ENV: "production" }));
  assert.throws(() => googleProvider({ ...env, MINUFORM_PUBLIC_ORIGIN: "http://example.test" }));

  const allowedEmail = "tester@example.test";
  const restricted = googleProvider({ ...env, MINUFORM_GOOGLE_ALLOWED_EMAIL: allowedEmail });
  for (const invalidEmail of ["", "invalid", "first@example.test,second@example.test"]) {
    assert.throws(() => googleProvider({ ...env, MINUFORM_GOOGLE_ALLOWED_EMAIL: invalidEmail }));
  }

  const verifier = randomSecret();
  const state = randomSecret();
  const nonce = randomSecret();
  const url = await provider.authorize(state, nonce, verifier);
  assert.equal(url.searchParams.get("redirect_uri"), callback);
  assert.equal(url.searchParams.get("scope"), "openid");
  const restrictedUrl = await restricted.authorize(state, nonce, verifier);
  assert.equal(restrictedUrl.searchParams.get("scope"), "openid email");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("code_challenge"), createHash("sha256").update(verifier).digest("base64url"));

  const key = await generateKeyPair("RS256");
  const jwk = { ...await exportJWK(key.publicKey), alg: "RS256", kid: "google" };
  let token: string;
  t.mock.method(globalThis, "fetch", async (input: string | URL, options?: RequestInit) => {
    if (String(input) === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [jwk] });
    assert.equal(String(input), "https://oauth2.googleapis.com/token");
    const body = new URLSearchParams(String(options?.body));
    assert.equal(body.get("redirect_uri"), callback);
    assert.equal(body.get("code_verifier"), verifier);
    assert.equal(body.get("client_secret"), clientSecret);
    return Response.json({ id_token: token, access_token: "fixture-token", token_type: "Bearer" });
  });

  async function signed(claims: Record<string, unknown> = {}, privateKey = key.privateKey) {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ iss: issuer, sub: "google-subject", aud: clientId, nonce, iat: now, exp: now + 300, ...claims })
      .setProtectedHeader({ alg: "RS256", kid: "google" }).sign(privateKey);
  }

  const params = new URLSearchParams({ state, code: "fixture-code" });
  token = await signed();
  assert.deepEqual(await provider.verify(params, state, nonce, verifier), { issuer, subject: "google-subject" });
  for (const claims of [
    {},
    { email: allowedEmail, email_verified: false },
    { email: allowedEmail, email_verified: "true" },
    { email: "other@example.test", email_verified: true },
  ]) {
    token = await signed(claims);
    await assert.rejects(() => restricted.verify(params, state, nonce, verifier), /not authorized/);
  }
  token = await signed({ email: allowedEmail.toUpperCase(), email_verified: true });
  assert.deepEqual(await restricted.verify(params, state, nonce, verifier), { issuer, subject: "google-subject" });
  await assert.rejects(() => provider.verify(params, "wrong-state", nonce, verifier));
  for (const claims of [{ nonce: "wrong" }, { aud: "wrong" }, { iss: "https://wrong.test" }, { exp: 1 }]) {
    token = await signed(claims);
    await assert.rejects(() => provider.verify(params, state, nonce, verifier));
  }
  token = await signed({}, (await generateKeyPair("RS256")).privateKey);
  await assert.rejects(() => provider.verify(params, state, nonce, verifier));
});
