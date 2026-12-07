import { NextResponse } from "next/server";
import { authCookie, authCookieOptions, getAccountService, requestSession, sameOrigin } from "../../../auth";

const headers = { "Cache-Control": "no-store" };

function message(text: string, status: number) {
  return NextResponse.json({ message: text }, { status, headers });
}

export async function GET(request: Request) {
  const account = await requestSession(request);
  if (!account) return message("Sign in to manage your account.", 401);
  const query = new URL(request.url).searchParams;
  if (query.get("userId") !== account.userId) return message("The signed-in account changed. Reload Settings.", 409);
  const service = getAccountService();
  if (query.get("export") !== "1") {
    return NextResponse.json(await service.settings(account), { headers });
  }
  const data = await service.export(account);
  if (!data) return message("The workspace is unavailable.", 404);
  return NextResponse.json(data, { headers: { ...headers, "Content-Disposition": 'attachment; filename="minuform-account.json"' } });
}

export async function POST(request: Request) {
  const desktop = request.headers.has("authorization");
  if (!desktop && !sameOrigin(request)) return message("Origin is not allowed.", 403);
  const account = await requestSession(request);
  if (!account) return message("Sign in to manage your account.", 401);
  const body: unknown = await request.json().catch(() => undefined);
  if (!body || typeof body !== "object" || !("userId" in body) || body.userId !== account.userId || !("action" in body)) {
    return message("The account changed or the request was invalid. Reload Settings.", 400);
  }
  const service = getAccountService();
  if (body.action === "revoke" && "sessionId" in body && typeof body.sessionId === "string" && body.sessionId !== account.sessionId) {
    await service.revoke(account.userId, body.sessionId);
    return new NextResponse(null, { status: 204, headers });
  }
  if (body.action !== "delete" || !("confirmation" in body) || body.confirmation !== "DELETE") {
    return message("Confirm the account action and try again.", 400);
  }

  const result = await service.remove(account);
  if (result === "unauthenticated") return message("Sign in again before deleting your account.", 401);
  if (result === "active_timer") return message("Stop the active timer before deleting this account.", 409);
  const response = new NextResponse(null, { status: 204, headers });
  if (!desktop) response.cookies.set(authCookie("session"), "", authCookieOptions(0));
  return response;
}
