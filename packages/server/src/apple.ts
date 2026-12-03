import * as oidc from "openid-client";
import { importPKCS8, SignJWT } from "jose";

const issuer = "https://appleid.apple.com";

export function appleProvider(env: NodeJS.ProcessEnv) {
  const { APPLE_CLIENT_ID: clientId, APPLE_TEAM_ID: teamId, APPLE_KEY_ID: keyId, APPLE_PRIVATE_KEY: key,
    MINUFORM_PUBLIC_ORIGIN: publicOrigin } = env;
  if (!clientId || !teamId || !keyId || !key || !publicOrigin) throw new Error("Apple sign-in is not configured");
  const origin = new URL(publicOrigin);
  if (origin.protocol !== "https:" || origin.origin !== publicOrigin) throw new Error("Expected an HTTPS public origin");
  const callback = new URL("/api/v1/auth/apple/callback", origin);
  function configuration(secret?: string) {
    const config = new oidc.Configuration({
      issuer,
      authorization_endpoint: issuer + "/auth/authorize",
      token_endpoint: issuer + "/auth/token",
      jwks_uri: issuer + "/auth/keys",
    }, clientId!, { id_token_signed_response_alg: "RS256" }, secret ? oidc.ClientSecretPost(secret) : oidc.None());
    oidc.enableNonRepudiationChecks(config);
    return config;
  }
  return {
    authorize(state: string, nonce: string) {
      return oidc.buildAuthorizationUrl(configuration(), {
        redirect_uri: callback.href, response_mode: "form_post", scope: "email", state, nonce,
      });
    },
    async verify(request: Request, state: string, nonce: string) {
      const secret = await new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: keyId })
        .setIssuer(teamId).setSubject(clientId).setAudience(issuer).setIssuedAt().setExpirationTime("5m")
        .sign(await importPKCS8(key.replaceAll("\\n", "\n"), "ES256"));
      const response = await oidc.authorizationCodeGrant(configuration(secret), request, {
        expectedState: state, expectedNonce: nonce,
      });
      const claims = response.claims();
      if (!claims?.sub) throw new Error("Apple subject is missing");
      // Relay addresses are valid. Identity and workspace lookup never depend on email.
      return { issuer: claims.iss, subject: claims.sub };
    },
  };
}
