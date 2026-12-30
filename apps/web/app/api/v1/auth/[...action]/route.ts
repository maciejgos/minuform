import { secretPattern } from "@minuform/server/auth";
import { NextRequest, NextResponse } from "next/server";
import { authCookie, authCookieOptions, desktopToken, getAuth, getProvider, sameOrigin } from "../../../../auth";

const attemptCookie = (state: string) => authCookie("google-" + state);
const consentCookie = (state: string) => authCookie("agent-consent-" + state);
const validConsent = (value?: string | null): value is string => !!value && /^[A-Za-z0-9_-]{1,3000}$/.test(value);
const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

type Context = { params: Promise<{ action: string[] }> };

function go(path: string) {
  const origin = process.env.MINUFORM_PUBLIC_ORIGIN;
  const location = path.startsWith("/") && origin ? new URL(path, origin).href : path;
  return new NextResponse(null, { status: 303, headers: { ...noStore, Location: location } });
}

function json(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: noStore });
}

function appReturn(result?: { challenge: string } & ({ code: string } | { error: string })) {
  const url = new URL(result ? "minuform://auth/callback" : "minuform://auth/retry");
  if (result) url.search = new URLSearchParams(result).toString();
  const instructions = result ? "" : "<p>This sign-in attempt expired. Open Minuform, cancel the pending attempt if shown, and try again.</p>";
  const href = url.href.replaceAll("&", "&amp;");
  return new NextResponse(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Return to Minuform</title></head><body><main><h1>Return to Minuform</h1>${instructions}<p><a href="${href}">Open Minuform</a></p></main></body></html>`,
    { headers: { ...noStore, "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" } },
  );
}

async function start(challenge?: string, consent?: string) {
  const provider = getProvider();
  const attempt = await getAuth().begin(challenge);
  const response = go((await provider.authorize(attempt.state, attempt.nonce, attempt.browser)).href);
  response.cookies.set(attemptCookie(attempt.state), attempt.browser, authCookieOptions(600));
  if (validConsent(consent)) response.cookies.set(consentCookie(attempt.state), consent, authCookieOptions(600));
  return response;
}

export async function GET(request: NextRequest, context: Context) {
  const action = (await context.params).action.join("/");
  if (action === "session") {
    const token = desktopToken(request);
    if (!token) return json({ error: "unauthenticated" }, 401);
    try {
      const account = await getAuth().current(token, "desktop");
      return account ? json(account) : json({ error: "unauthenticated" }, 401);
    } catch {
      return json({ error: "unavailable" }, 503);
    }
  }
  if (action === "google/callback") {
    try {
      return await callback(request);
    } catch {
      return go("/sign-in?result=failed");
    }
  }
  if (action !== "desktop/start") return json({ error: "not_found" }, 404);
  const challenge = request.nextUrl.searchParams.get("challenge");
  if (!challenge || !secretPattern.test(challenge)) return json({ error: "invalid_request" }, 400);
  try {
    return await start(challenge);
  } catch {
    return go("/sign-in?result=unavailable");
  }
}

async function callback(request: NextRequest) {
  const body = request.nextUrl.searchParams;
  if (["state", "code", "error"].some(key => body.getAll(key).length > 1)) return go("/sign-in?result=expired");
  const state = body.get("state");
  if (!state || !secretPattern.test(state)) return go("/sign-in?result=expired");
  const expired = () => state.startsWith("d") ? appReturn() : go("/sign-in?result=expired");
  const cookieName = attemptCookie(state);
  const browser = request.cookies.get(cookieName)?.value;
  if (!browser || !secretPattern.test(browser)) {
    return expired();
  }
  const attempt = await getAuth().consumeAttempt(state, browser);
  if (!attempt) return expired();

  function finish(response: NextResponse) {
    response.cookies.set(cookieName, "", authCookieOptions(0));
    response.cookies.set(consentCookie(state!), "", authCookieOptions(0));
    return response;
  }

  function failed(error: string) {
    return finish(attempt.challenge ? appReturn({ challenge: attempt.challenge, error }) : go("/sign-in?result=" + error));
  }

  if (body.get("error")) return failed(body.get("error") === "access_denied" ? "canceled" : "failed");
  try {
    const identity = await getProvider().verify(body, state, attempt.nonce, browser);
    const result = await getAuth().complete(identity.issuer, identity.subject, attempt.challenge);
    if (result.kind === "desktop" && attempt.challenge) return finish(appReturn({ challenge: attempt.challenge, code: result.secret }));
    if (result.kind !== "web") return failed("failed");
    const consent = request.cookies.get(consentCookie(state))?.value;
    // The path is fixed. Decoded input is normalized exclusively as query data.
    const response = go(validConsent(consent)
      ? "/oauth/authorize?" + new URLSearchParams(Buffer.from(consent, "base64url").toString()).toString()
      : "/");
    response.cookies.set(authCookie("session"), result.secret, authCookieOptions(7 * 86_400));
    return finish(response);
  } catch {
    return failed("failed");
  }
}

async function readForm(request: NextRequest) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded") return;
  const text = await request.text();
  if (text.length > 8_192) return;
  const params = new URLSearchParams(text);
  if (["state", "code", "error"].some(key => params.getAll(key).length > 1)) return;
  return params;
}

export async function POST(request: NextRequest, context: Context) {
  const action = (await context.params).action.join("/");
  try {
    if (action === "google/start" || action === "sign-out") {
      if (action === "google/start" && !process.env.MINUFORM_PUBLIC_ORIGIN) return go("/sign-in?result=unavailable");
      if (!sameOrigin(request)) {
        return json({ error: "forbidden" }, 403);
      }
      if (action === "google/start") {
        try {
          const consent = (await readForm(request))?.get("agent_consent");
          return await start(undefined, validConsent(consent) ? consent : undefined);
        } catch {
          return go("/sign-in?result=unavailable");
        }
      }
      const secret = request.cookies.get(authCookie("session"))?.value;
      if (secret && secretPattern.test(secret)) await getAuth().revokeWeb(secret);
      const response = go("/sign-in");
      response.cookies.set(authCookie("session"), "", authCookieOptions(0));
      return response;
    }

    if (!["desktop/exchange", "desktop/refresh", "desktop/sign-out"].includes(action)) {
      return json({ error: "not_found" }, 404);
    }
    const form = await readForm(request);
    const code = form?.get("code");
    const verifier = form?.get("verifier");
    if (action === "desktop/exchange") {
      if (!code || !verifier || !secretPattern.test(code) || !secretPattern.test(verifier)) {
        return json({ error: "invalid_request" }, 400);
      }
      const credentials = await getAuth().exchange(code, verifier);
      return credentials ? json(credentials) : json({ error: "invalid_code" }, 401);
    }
    const refreshToken = form?.get("refresh_token");
    if (!refreshToken || !secretPattern.test(refreshToken)) return json({ error: "invalid_request" }, 400);
    if (action === "desktop/sign-out") {
      await getAuth().revokeDesktop(refreshToken);
      return new NextResponse(null, { status: 204, headers: noStore });
    }
    const operation = form?.get("operation");
    if (!operation || !secretPattern.test(operation)) return json({ error: "invalid_request" }, 400);
    const result = await getAuth().refresh(refreshToken, operation);
    return json(result, result.status === "active" ? 200 : 401);
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}
