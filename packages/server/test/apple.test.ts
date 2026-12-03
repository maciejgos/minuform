import assert from "node:assert/strict";
import test from "node:test";
import { exportJWK, exportPKCS8, generateKeyPair, jwtVerify, SignJWT } from "jose";
import { appleProvider } from "../src/apple.ts";

test("Apple callback validates a signed ID token with the expected issuer, audience, nonce and expiry", async t => {
  const client = await generateKeyPair("ES256", { extractable: true });
  const apple = await generateKeyPair("RS256");
  const issuer = "https://appleid.apple.com";
  const origin = "https://staging.example.test";
  const clientId = "app.minuform.test";
  const callback = origin + "/api/v1/auth/apple/callback";
  const nonce = "original-nonce";
  const state = "original-state";
  const provider = appleProvider({
    APPLE_CLIENT_ID: clientId, APPLE_TEAM_ID: "test-team", APPLE_KEY_ID: "test-key",
    APPLE_PRIVATE_KEY: await exportPKCS8(client.privateKey), MINUFORM_PUBLIC_ORIGIN: origin,
  });

  let idToken: string;
  const appleJwk = await exportJWK(apple.publicKey);
  const fetch = t.mock.method(globalThis, "fetch", async (input: string | URL, options?: RequestInit) => {
    if (String(input) === issuer + "/auth/keys") {
      return Response.json({ keys: [{ ...appleJwk, kid: "apple", alg: "RS256" }] });
    }
    assert.equal(String(input), issuer + "/auth/token");
    assert.equal(options?.method, "POST");
    const body = new URLSearchParams(String(options?.body));
    assert.equal(body.get("redirect_uri"), callback);
    assert.equal(body.get("client_id"), clientId);
    assert.equal(body.get("code"), "apple-code");
    const secret = body.get("client_secret");
    assert.ok(secret);
    const { payload } = await jwtVerify(secret, client.publicKey, { issuer: "test-team", audience: issuer });
    assert.equal(payload.sub, clientId);
    return Response.json({ id_token: idToken, access_token: "provider-token", token_type: "Bearer" });
  });

  function signedToken(changes: Record<string, unknown> = {}, key = apple.privateKey) {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
      iss: issuer, aud: clientId, sub: "apple-subject", iat: now, exp: now + 300, nonce,
      email: "example@privaterelay.appleid.com", ...changes,
    }).setProtectedHeader({ alg: "RS256", kid: "apple" }).sign(key);
  }

  function form(redirectState = state) {
    return new Request(callback, { method: "POST", body: new URLSearchParams({ state: redirectState, code: "apple-code" }) });
  }

  const url = provider.authorize(state, nonce);
  assert.equal(url.searchParams.get("response_mode"), "form_post");
  assert.equal(url.searchParams.get("redirect_uri"), callback);
  idToken = await signedToken();
  assert.deepEqual(await provider.verify(form(), state, nonce), { issuer, subject: "apple-subject" });
  assert.equal(fetch.mock.callCount(), 2);
  await assert.rejects(provider.verify(form("wrong-state"), state, nonce));
  for (const claims of [{ nonce: "mismatch" }, { aud: "mismatch" }, { iss: "https://wrong.test" }, { exp: 1 }]) {
    idToken = await signedToken(claims);
    await assert.rejects(provider.verify(form(), state, nonce));
  }
  idToken = await signedToken({}, (await generateKeyPair("RS256")).privateKey);
  await assert.rejects(provider.verify(form(), state, nonce));
});
