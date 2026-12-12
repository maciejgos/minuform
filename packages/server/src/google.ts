import * as oidc from "openid-client";

const issuer = "https://accounts.google.com";

export function googleProvider(env: NodeJS.ProcessEnv) {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret,
    MINUFORM_PUBLIC_ORIGIN: publicOrigin } = env;
  if (!clientId || !clientSecret || !publicOrigin) throw new Error("Google sign-in is not configured");
  const allowedEmail = env.MINUFORM_GOOGLE_ALLOWED_EMAIL?.trim().toLowerCase();
  if (allowedEmail !== undefined && !/^[^\s@,]+@[^\s@,]+$/.test(allowedEmail)) {
    throw new Error("Expected one Google account email address");
  }
  const origin = new URL(publicOrigin);
  const local = env.NODE_ENV === "development" && origin.protocol === "http:" && origin.hostname === "localhost";
  if (origin.origin !== publicOrigin || (origin.protocol !== "https:" && !local)) {
    throw new Error("Expected an HTTPS public origin or localhost in development");
  }
  const callback = new URL("/api/v1/auth/google/callback", origin);
  const configuration = new oidc.Configuration({
    issuer,
    authorization_endpoint: issuer + "/o/oauth2/v2/auth",
    token_endpoint: "https://oauth2.googleapis.com/token",
    jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
    code_challenge_methods_supported: ["S256"],
  }, clientId, { id_token_signed_response_alg: "RS256" }, oidc.ClientSecretPost(clientSecret));
  oidc.enableNonRepudiationChecks(configuration);

  return {
    async authorize(state: string, nonce: string, verifier: string) {
      return oidc.buildAuthorizationUrl(configuration, {
        redirect_uri: callback.href, scope: allowedEmail === undefined ? "openid" : "openid email", state, nonce,
        code_challenge_method: "S256",
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      });
    },
    async verify(params: URLSearchParams, state: string, nonce: string, verifier: string) {
      const url = new URL(callback);
      url.search = params.toString();
      const response = await oidc.authorizationCodeGrant(configuration, url, {
        expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier,
      });
      const claims = response.claims();
      if (!claims?.sub) throw new Error("Google subject is missing");
      if (allowedEmail !== undefined && (
        claims.email_verified !== true || typeof claims.email !== "string" || claims.email.toLowerCase() !== allowedEmail
      )) {
        throw new Error("Google account is not authorized");
      }
      return { issuer, subject: claims.sub };
    },
  };
}
